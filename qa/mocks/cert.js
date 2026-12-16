// Self-signed RSA certificate made at run time (nothing is ever written to disk or committed). Plain DER, no library:
// modules/tvbeam-tls/ios/PhoneIdentity.swift writes the same fields, and this version is what jest checks.
const crypto = require('node:crypto');

const tagged = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  let size = [body.length];
  if (body.length >= 0x80) {
    size = [];
    for (let n = body.length; n; n >>= 8) size.unshift(n & 255);
    size.unshift(0x80 | size.length);
  }
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...parts) => tagged(0x30, ...parts);
const SHA256_RSA = seq(Buffer.from('06092a864886f70d01010b0500', 'hex'));
const field = (last, text) => tagged(0x31, seq(Buffer.from([0x06, 3, 0x55, 4, last]), tagged(0x0c, Buffer.from(text))));
const time = (ms) => {
  const t = new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z';
  return t >= '2050' ? tagged(0x18, Buffer.from(t)) : tagged(0x17, Buffer.from(t.slice(2)));
};

const made = new Map();
/** The same TV keeps its certificate between two starts (and making a key takes time); `makeCert` = a new one. */
function certOf(commonName) {
  if (!made.has(commonName)) made.set(commonName, makeCert(commonName));
  return made.get(commonName);
}

/** `qualifier` = dnQualifier (2.5.4.46), where some Android TVs put their model. */
function makeCert(commonName, { qualifier } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const name = seq(...(qualifier ? [field(46, qualifier)] : []), field(3, commonName));
  const day = 86_400_000;
  const serial = Buffer.concat([Buffer.from([1]), crypto.randomBytes(7)]);
  const body = seq(
    Buffer.from('a003020102', 'hex'),
    tagged(0x02, serial),
    SHA256_RSA,
    name,
    seq(time(Date.now() - day), time(Date.now() + 30 * 365 * day)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const der = seq(body, SHA256_RSA, tagged(0x03, Buffer.from([0]), crypto.sign('sha256', body, privateKey)));
  const cert = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`;
  return { der, cert, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

module.exports = { makeCert, certOf };
