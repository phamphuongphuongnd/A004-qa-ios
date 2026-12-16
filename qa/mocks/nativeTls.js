// modules/tvbeam-tls in Node, so jest runs the real protocol code against the mock TVs over real sockets.
// `map(host, port)` sends a pretend address such as 192.168.1.50:8002 to a mock on this PC; null = nothing listens there.
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { certOf } = require('./cert');

const fail = (code) => Object.assign(new Error(code), { code });
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const NONE = new Uint8Array(0);

function createNativeTls(map = (host, port) => ({ host, port })) {
  const links = new Map();
  const early = new Set();
  const woken = [];
  let me;
  const mine = () => (me ??= certOf('TVBeam'));

  const codeOf = (e) => {
    if (e.code === 'ECONNREFUSED') return 'ERR_REFUSED';
    return /^ERR_SSL|EPROTO|ECONNRESET/.test(e.code ?? '') ? 'ERR_TLS' : 'ERR_UNREACHABLE';
  };
  return {
    woken,
    openLinks: () => links.size,
    open(id, host, port, useTls, pin, identity, timeoutMs) {
      return new Promise((resolve, reject) => {
        const to = map(host, port);
        const link = { chunks: [], ended: false, waiting: null, socket: null, close: null };
        const end = (code) => {
          clearTimeout(timer);
          links.delete(id);
          link.socket?.destroy();
          reject(fail(code));
        };
        const timer = setTimeout(() => end('ERR_TIMEOUT'), timeoutMs);
        if (early.delete(id)) return end('ERR_CLOSED');
        if (!to) return end('ERR_REFUSED');
        links.set(id, link);
        const options = { host: to.host, port: to.port };
        const own = identity ? { cert: mine().cert, key: mine().key } : {};
        const s = useTls ? tls.connect({ ...options, rejectUnauthorized: false, checkServerIdentity: () => undefined, ...own }) : net.connect(options);
        link.socket = s;
        link.close = () => end('ERR_CLOSED');
        const early1 = (e) => end(codeOf(e));
        s.on('error', early1);
        s.once(useTls ? 'secureConnect' : 'connect', () => {
          const der = useTls ? s.getPeerCertificate(true).raw : NONE;
          if (useTls && pin && pin.toLowerCase() !== sha256(der)) return end('ERR_CERT_CHANGED');
          clearTimeout(timer);
          s.setNoDelay(true);
          const give = (b) => {
            const w = link.waiting;
            link.waiting = null;
            if (w) w(b);
            else if (b.length) link.chunks.push(b);
          };
          const stop = () => {
            link.ended = true;
            give(NONE);
          };
          s.off('error', early1);
          for (const event of ['error', 'close', 'end']) s.on(event, stop);
          s.on('data', (d) => give(new Uint8Array(d)));
          link.close = () => {
            stop();
            s.end();
            setTimeout(() => s.destroy(), 200).unref();
          };
          resolve(new Uint8Array(der));
        });
      });
    },
    read(id) {
      const link = links.get(id);
      if (!link) return Promise.resolve(NONE);
      if (link.chunks.length) return Promise.resolve(link.chunks.shift());
      return link.ended ? Promise.resolve(NONE) : new Promise((r) => (link.waiting = r));
    },
    write(id, bytes) {
      const link = links.get(id);
      if (!link || link.ended) return Promise.reject(fail('ERR_CLOSED'));
      return new Promise((resolve, reject) => link.socket.write(Buffer.from(bytes), (e) => (e ? reject(fail('ERR_CLOSED')) : resolve())));
    },
    close(id) {
      const link = links.get(id);
      if (!link) return void early.add(id);
      links.delete(id);
      link.close();
    },
    identity: async () => new Uint8Array(mine().der),
    wake: async (macs, host) => void woken.push({ macs, host }),
  };
}

module.exports = { createNativeTls };
