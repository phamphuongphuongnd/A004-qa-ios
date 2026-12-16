/** @jest-environment node */
import { createHash, X509Certificate } from 'node:crypto';

import { androidTvSubject, rsaNumbers } from '../androidtv/certificate';
import { Deframer, Fields, framed, message } from '../androidtv/protobuf';
import { concat, dropLastChar, fromBase64, fromHex, fromUtf8, toBase64, toHex, utf8 } from '../link/bytes';
import { createWire } from '../link/link';
import { eventually, makeRig, never, sleep, TV_IP, type Rig } from '../testing/harness';
import { WsLink } from '../link/ws';

/* eslint-disable @typescript-eslint/no-require-imports */
const { makeCert } = require('../../../qa/mocks/cert') as { makeCert(cn: string, o?: { qualifier?: string }): { der: Buffer; cert: string } };
interface Peer {
  on(event: 'message', l: (data: Buffer, binary: boolean) => void): void;
  send(data: string | Buffer, options?: { binary?: boolean; fin?: boolean }): void;
  ping(): void;
  close(): void;
  terminate(): void;
}
interface Server {
  clients: Set<Peer>;
  on(event: 'connection', l: (peer: Peer) => void): void;
  once(event: 'listening', l: (v?: unknown) => void): void;
  address(): { port: number };
  close(l?: (v?: unknown) => void): void;
}
const { WebSocketServer } = require('ws') as { WebSocketServer: new (o: { port: number; host: string }) => Server };

describe('bytes', () => {
  it('base64 and hex both ways, as Node does', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'Tiếng Việt 👨‍👩‍👧']) {
      const b = utf8(text);
      expect(toBase64(b)).toBe(Buffer.from(text).toString('base64'));
      expect(fromUtf8(fromBase64(toBase64(b)))).toBe(text);
      expect(toHex(b)).toBe(Buffer.from(text).toString('hex'));
    }
    expect(fromHex('0aFf')).toEqual(Uint8Array.of(10, 255));
    expect(fromHex('0g')).toBeNull();
    expect(fromHex('abc')).toBeNull();
  });
  it('deletes what the user sees as one character', () => {
    expect(dropLastChar('phở')).toBe('ph');
    expect(dropLastChar('phở'.normalize('NFD'))).toBe('ph');
    expect(dropLastChar('a👨‍👩‍👧')).toBe('a');
    expect(dropLastChar('a👍🏽')).toBe('a');
    expect(dropLastChar('🇻🇳🇻🇳')).toBe('🇻🇳');
    expect(dropLastChar('a❤️')).toBe('a');
    expect(dropLastChar('')).toBe('');
  });
});

describe('protobuf', () => {
  it('matches the example of the protobuf guide', () => {
    expect(toHex(message([1, 150]))).toBe('089601');
    expect(toHex(message([2, 'testing']))).toBe('120774657374696e67');
  });
  it('reads back, skips what it does not know, refuses a cut message', () => {
    const m = new Fields(concat(message([1, 300], [90, message([1, 'é'])]), Uint8Array.of(0x1d, 1, 2, 3, 4, 0x21, 1, 2, 3, 4, 5, 6, 7, 8), message([5, true])));
    expect([m.int(1), m.sub(90).text(1), m.int(5), m.has(3), m.has(4), m.has(6), m.int(6)]).toEqual([300, 'é', 1, true, true, false, 0]);
    expect(() => new Fields(message([2, 'abc']).subarray(0, 3))).toThrow();
  });
  it('cuts a stream wherever it is torn', () => {
    const big = message([1, 'x'.repeat(300)]);
    const all = concat(framed(message([1, 1])), framed(big), framed(new Uint8Array(0)));
    for (const size of [1, 2, 7, 1000]) {
      const d = new Deframer();
      const out: Uint8Array[] = [];
      for (let i = 0; i < all.length; i += size) out.push(...d.push(all.subarray(i, i + size)));
      expect(out.map(toHex)).toEqual([toHex(message([1, 1])), toHex(big), '']);
    }
    expect(() => new Deframer().push(Uint8Array.of(0xff, 0xff, 0xff, 0x7f))).toThrow();
  });
});

describe('certificate', () => {
  it('finds the same numbers as Node', () => {
    const c = makeCert('atvremote/darcy/darcy/SHIELD Android TV/AA:BB:CC:DD:EE:FF');
    const jwk = new X509Certificate(c.der).publicKey.export({ format: 'jwk' });
    const { n, e } = rsaNumbers(new Uint8Array(c.der));
    expect(toHex(n)).toBe(Buffer.from(jwk.n!, 'base64url').toString('hex'));
    expect(toHex(e)).toBe('010001');
    expect(androidTvSubject(new Uint8Array(c.der))).toEqual({ name: 'SHIELD Android TV', mac: 'aa:bb:cc:dd:ee:ff' });
  });
  it('reads the second way of naming, refuses other devices and noise', () => {
    const c = makeCert('atvremote/AA:BB:CC:DD:EE:FF', { qualifier: 'fugu/fugu/Nexus Player' });
    expect(androidTvSubject(new Uint8Array(c.der))).toEqual({ name: 'Nexus Player', mac: 'aa:bb:cc:dd:ee:ff' });
    expect(androidTvSubject(new Uint8Array(makeCert('nas.local').der))).toBeNull();
    expect(() => rsaNumbers(Uint8Array.of(0x30, 0x82, 0xff))).toThrow();
  });
  it('the mock certificate is valid for others too (the iPhone code writes the same fields)', () => {
    const c = new X509Certificate(makeCert('TVBeam').der);
    expect(c.subject).toBe('CN=TVBeam');
    expect(c.verify(c.publicKey)).toBe(true);
    expect(Date.parse(c.validTo)).toBeGreaterThan(Date.now() + 29 * 365 * 86_400_000);
  });
});

describe('WebSocket', () => {
  let server: Server;
  let port: number;
  const open: WsLink[] = [];
  beforeEach(async () => {
    server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => server.once('listening', r));
    port = server.address().port;
  });
  afterEach(async () => {
    open.splice(0).forEach((w) => w.close());
    server.clients.forEach((c) => c.terminate());
    await new Promise((r) => server.close(r));
  });
  const rig = makeRig();
  const connect = async (more: { pingEveryMs?: number; deadAfterMs?: number } = {}) => {
    const native = (require('../../../qa/mocks/nativeTls') as { createNativeTls(): never }).createNativeTls();
    const wire = createWire({ ...rig.deps.wire, native });
    const link = await wire.open({ host: '127.0.0.1', port, tls: null }, 2000, never());
    const ws = await WsLink.open(link, { host: '127.0.0.1', port, path: '/x', random: rig.deps.wire.random, timeoutMs: 2000, ...more });
    open.push(ws);
    return ws;
  };

  it.each([0, 5, 125, 126, 65535, 65536, 300_000])('carries %i characters both ways', async (size) => {
    server.on('connection', (c) => c.on('message', (d, binary) => c.send(d, { binary })));
    const ws = await connect();
    const back = new Promise<string>((r) => ws.listen(r, () => {}));
    const text = 'ễ'.repeat(Math.ceil(size / 3));
    await ws.send(text);
    expect(await back).toBe(text);
  });
  it('joins a message sent in parts and keeps what comes before anyone listens', async () => {
    server.on('connection', (c) => {
      c.send('first');
      c.send('sec', { fin: false });
      c.ping();
      c.send('ond', { fin: true });
    });
    const ws = await connect();
    await sleep(50);
    const got: string[] = [];
    ws.listen((t) => got.push(t), () => {});
    await eventually(() => got.length === 2);
    expect(got).toEqual(['first', 'second']);
  });
  it('says when the TV hangs up, once, and does not when we do', async () => {
    let ended = 0;
    server.on('connection', (c) => setTimeout(() => c.close(), 30));
    const ws = await connect();
    ws.listen(() => {}, () => ended++);
    await eventually(() => ended === 1);
    await expect(ws.send('x')).rejects.toThrow();
    const mine = await connect();
    mine.listen(() => {}, () => (ended += 10));
    mine.close();
    await sleep(60);
    expect(ended).toBe(1);
  });
  it('notices a TV that fell silent', async () => {
    server.on('connection', (c) => setTimeout(() => (c as unknown as { _socket: { pause(): void } })._socket.pause(), 60));
    const ws = await connect({ pingEveryMs: 30, deadAfterMs: 200 });
    let ended = false;
    ws.listen(() => {}, () => (ended = true));
    await eventually(() => ended, 1500);
  });
  it('refuses a page that is not WebSocket', async () => {
    server.close();
    const web = (require('node:http') as typeof import('node:http')).createServer((_, res) => res.writeHead(404).end());
    await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
    port = (web.address() as { port: number }).port;
    await expect(connect()).rejects.toMatchObject({ name: 'WsRefused', status: 404 });
    web.close();
  });
});

describe('pin', () => {
  let rig: Rig;
  beforeEach(() => (rig = makeRig()));
  afterEach(() => rig.stop());
  it('accepts the kept certificate only, before anything is sent', async () => {
    const tv = await rig.start('lg', { closedPlain: true });
    const target = (pin: string | null) => ({ host: TV_IP, port: 3001, tls: { pin } });
    const first = await rig.deps.wire.open(target(null), 2000, never());
    expect(first.fingerprint).toBe(createHash('sha256').update(first.certificate!).digest('hex'));
    first.close();
    (await rig.deps.wire.open(target(first.fingerprint), 2000, never())).close();
    await tv.newCertificate();
    await expect(rig.deps.wire.open(target(first.fingerprint), 2000, never())).rejects.toMatchObject({ kind: 'certChanged' });
    expect(tv.tv.received).toBe(0);
  });
  it('an abort ends the attempt and leaves no connection', async () => {
    await rig.start('lg');
    const c = new AbortController();
    const opening = rig.deps.wire.open({ host: TV_IP, port: 3001, tls: { pin: null } }, 2000, c.signal);
    c.abort();
    await expect(opening).rejects.toMatchObject({ kind: 'aborted' });
    expect(rig.native.openLinks()).toBe(0);
  });
});
