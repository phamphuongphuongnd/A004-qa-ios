// Mock Android TV, Remote v2: pairing port (Polo) and remote port, both TLS with a client certificate. It has its own
// protobuf writer and reader on purpose: a mistake in src/remotes/androidtv/protobuf.ts must not cancel itself out.
// It proves only that TVBeam sends what docs/lanes/L5.md says an Android TV expects. It says nothing about a real TV.
const crypto = require('node:crypto');
const tls = require('node:tls');
const { certOf, makeCert } = require('./cert');
const { slowQueue, power } = require('./common');

const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do {
    out.push(Number(v & 127n) | (v > 127n ? 128 : 0));
    v >>= 7n;
  } while (v);
  return Buffer.from(out);
};
const num = (field, n) => Buffer.concat([varint(field << 3), varint(n)]);
const len = (field, body) => {
  const b = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  return Buffer.concat([varint((field << 3) | 2), varint(b.length), b]);
};
const msg = (...parts) => Buffer.concat(parts);
const readVarint = (b, at) => {
  let v = 0n;
  for (let i = 0; at + i < b.length; i++) {
    v |= BigInt(b[at + i] & 127) << BigInt(7 * i);
    if (b[at + i] < 128) return [Number(v), at + i + 1];
  }
  return null;
};
const parse = (b) => {
  const out = {};
  for (let at = 0; at < b.length; ) {
    let key, value;
    [key, at] = readVarint(b, at);
    if ((key & 7) === 0) [value, at] = readVarint(b, at);
    else if ((key & 7) === 2) {
      const [size, from] = readVarint(b, at);
      at = from + size;
      if (at > b.length) throw new Error('mock: cut short');
      value = b.subarray(from, at);
    } else throw new Error(`mock: wire type ${key & 7}`);
    out[key >> 3] = value;
  }
  return out;
};
const onMessages = (socket, take) => {
  let left = Buffer.alloc(0);
  socket.on('data', (d) => {
    left = Buffer.concat([left, d]);
    for (;;) {
      const size = readVarint(left, 0);
      if (!size || left.length < size[0] + size[1]) return;
      take(parse(left.subarray(size[1], size[0] + size[1])));
      left = left.subarray(size[0] + size[1]);
    }
  });
};

const numbers = (certificate) => {
  const jwk = certificate.publicKey.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from(jwk.n, 'base64url'), Buffer.from(jwk.e, 'base64url')]);
};

/**
 * quirks: features = what it says it can do · vendor / model · badSecret = refuses that many right codes
 *         slowMs · silent = stops answering and pinging · pingMs · refuseApp = answers app links with an error · tls '1.2'
 */
async function startAndroidTv({ host = '127.0.0.1', ports = {}, ...quirks } = {}) {
  const q = {
    features: 639, vendor: 'Sony', model: 'BRAVIA 4K', badSecret: 0, slowMs: 0, silent: false, pingMs: 5000, refuseApp: false, tls: undefined, ...quirks,
  };
  const subject = 'atvremote/BRAVIA/BRAVIA/Living Room TV/aa:bb:cc:dd:ee:ff';
  let identity = certOf(subject);
  const paired = new Set();
  const tv = { keys: [], code: null, codes: 0, box: null, texts: [], opened: [], clientName: null, pongs: 0, received: 0, configured: null, faults: [], tlsUsed: null };
  const remotes = new Set();
  const print = (socket) => socket.getPeerX509Certificate()?.fingerprint256;

  const onPairing = (socket) => {
    let hash = null;
    const say = (status, ...fields) => {
      const body = msg(num(1, 2), num(2, status), ...fields);
      socket.write(msg(varint(body.length), body));
    };
    socket.on('close', () => {
      if (hash) tv.code = null;
    });
    onMessages(socket, (m) => {
      if (m[10]) {
        const r = parse(m[10]);
        tv.clientName = r[2]?.toString();
        return r[1]?.toString() === 'atvremote' ? say(200, len(11, len(1, 'Living Room TV'))) : say(400);
      }
      if (m[20]) return say(200, len(20, msg(len(1, msg(num(1, 3), num(2, 6))), num(3, 2))));
      if (m[30]) {
        const c = parse(m[30]);
        const e = parse(c[1]);
        if (e[1] !== 3 || e[2] !== 6 || c[2] !== 1) return say(401);
        const nonce = crypto.randomBytes(2);
        hash = crypto.createHash('sha256').update(numbers(socket.getPeerX509Certificate())).update(numbers(new crypto.X509Certificate(identity.der))).update(nonce).digest();
        tv.code = Buffer.concat([hash.subarray(0, 1), nonce]).toString('hex').toUpperCase();
        tv.codes++;
        return say(200, len(31, ''));
      }
      if (m[40]) {
        const given = parse(m[40])[1];
        if (q.badSecret > 0 || !hash || !given || !hash.equals(given)) {
          q.badSecret--;
          say(402);
        } else {
          paired.add(print(socket));
          say(200, len(41, len(1, given)));
        }
        return socket.end();
      }
      return say(400);
    });
  };

  const onCommand = (m, say) => {
    if (m[1]) {
      tv.configured = parse(m[1])[1];
      say(len(2, msg(num(1, tv.configured))));
    } else if (m[2]) {
      say(len(40, num(1, 1)));
      say(len(50, msg(len(3, q.model), num(6, 100), num(7, 12))));
    } else if (m[9]) {
      if (parse(m[9])[1] === 7) tv.pongs++;
      else say.heard?.();
    } else if (m[10]) {
      const k = parse(m[10]);
      if (k[2] !== 3) tv.faults.push('direction');
      tv.keys.push(k[1]);
      if (k[1] === 67 && tv.box) tv.box.text = [...tv.box.text].slice(0, -1).join('');
    } else if (m[21]) {
      const e = parse(m[21]);
      const value = parse(parse(e[3])[2]);
      const text = value[3].toString('utf8');
      if (value[1] !== text.length || value[2] !== text.length) tv.faults.push('cursor');
      tv.texts.push(text);
      if (tv.box && tv.box.counter === (e[1] ?? 0) && tv.box.field === (e[2] ?? 0)) tv.box.text += text;
    } else if (m[90]) {
      if (q.refuseApp) say(len(3, num(1, 1)));
      else tv.opened.push(parse(m[90])[1].toString());
    }
  };
  const onRemote = (socket) => {
    if (!paired.has(print(socket))) return socket.destroy();
    tv.tlsUsed = socket.getProtocol();
    const say = (body) => !socket.destroyed && !q.silent && socket.write(msg(varint(body.length), body));
    socket.say = say;
    remotes.add(socket);
    const ping = setInterval(() => say(len(8, msg(num(1, 7), num(2, 1)))), q.pingMs);
    socket.on('close', () => {
      clearInterval(ping);
      remotes.delete(socket);
    });
    const info = msg(len(1, q.model), len(2, q.vendor), num(3, 1), len(4, '13'), len(5, 'com.google.android.tv.remote.service'), len(6, '6.0'));
    say(len(1, msg(num(1, q.features), len(2, info))));
    const take = slowQueue(() => q.slowMs);
    onMessages(socket, (m) => {
      tv.received++;
      take(() => onCommand(m, say));
    });
  };

  const plug = power(() => {
    const options = { key: identity.key, cert: identity.cert, requestCert: true, rejectUnauthorized: false, ...(q.tls ? { maxVersion: `TLSv${q.tls}` } : {}) };
    return { pairing: tls.createServer(options, onPairing), remote: tls.createServer(options, onRemote) };
  }, host);
  let used = await plug.on(ports);

  return {
    tv, q,
    portMap: () => ({ 6466: used.remote, 6467: used.pairing }),
    openBox(text = '') {
      tv.box = { counter: 5, field: 9, text };
      const app = len(1, msg(num(1, 5), len(12, 'com.google.android.youtube.tv')));
      for (const s of remotes) s.say(len(20, msg(app, len(2, msg(num(1, 9), len(2, text))))));
      // Resolves when the phones know: the answer to a ping (another number than the regular ones) comes after it.
      return Promise.all(
        [...remotes].map(
          (s) =>
            new Promise((resolve) => {
              s.say.heard = resolve;
              s.once('close', resolve);
              s.say(len(8, msg(num(1, 8), num(2, 1))));
            }),
        ),
      );
    },
    closeBox: async () => void (tv.box = null),
    forgetPhones: () => paired.clear(),
    /** Also how the code goes away when the user presses Back on the TV. */
    open: () => plug.open(),
    cut: () => plug.cut(),
    off: () => plug.off(),
    on: async () => void (used = await plug.on(used)),
    async newCertificate() {
      await plug.off();
      identity = makeCert(subject);
      used = await plug.on(used);
    },
  };
}

module.exports = { startAndroidTv };
