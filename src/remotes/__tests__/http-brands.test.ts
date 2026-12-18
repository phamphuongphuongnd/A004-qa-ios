/** @jest-environment node */
/** Roku and Fire TV against their mocks (qa/mocks) over real sockets. This proves what TVBeam sends, not that a real one takes it. */
import { createProviders, remoteBrands } from '../brands';
import { PinnedHttp } from '../link/http';
import { LOOK_EVERY_MS } from '../roku/connection';
import { eventually, makeRig, never, person, sleep, TV_IP, type MockTv, type Rig } from '../testing/harness';
import type { PairingUi, RemoteBrand, RemoteConnection, RemoteDevice, RemoteKey } from '../types';

/** A silent TV takes its full time limits: some of these wait close to five seconds. */
jest.setTimeout(20_000);

let rig: Rig;
const open: RemoteConnection[] = [];
beforeEach(() => (rig = makeRig()));
afterEach(async () => {
  jest.useRealTimers();
  open.splice(0).forEach((c) => c.close());
  await rig.stop();
});

const nobody: PairingUi = { onPrompt: () => {}, askCode: () => Promise.reject(new Error('asked for a code')) };
async function paired(brand: 'roku' | 'firetv', quirks?: Record<string, unknown>) {
  const mock = await rig.start(brand, quirks);
  const device = (await rig.providers[brand].probe(TV_IP, AbortSignal.timeout(300)))!;
  const secret = await rig.providers[brand].pair(device, brand === 'roku' ? nobody : person(mock), never());
  const join = async (s = secret) => {
    const c = await rig.providers[brand].connect(device, s, never());
    open.push(c);
    return c;
  };
  return { mock, device, secret, join };
}
async function search(brand: RemoteBrand, count = 1): Promise<RemoteDevice[]> {
  const list: RemoteDevice[] = [];
  const end = new AbortController();
  const searching = rig.providers[brand].discover((d) => list.push(d), end.signal);
  await eventually(() => list.length >= count);
  await sleep(60);
  end.abort();
  await searching;
  return list;
}
const has = (c: RemoteConnection, ...keys: RemoteKey[]) => keys.map((k) => c.features.keys.has(k));
const pressAll = async (c: RemoteConnection) => {
  for (const key of c.features.keys) await c.press(key);
};

describe('roku', () => {
  it('is found by search and by address, with the name its owner gave it', async () => {
    await rig.start('roku');
    rig.net.ssdp = [
      { ip: TV_IP, headers: { st: 'roku:ecp', usn: 'uuid:roku:ecp:X0MOCKA004', location: 'http://10.9.9.9:80/evil' } },
      { ip: TV_IP, headers: { st: 'roku:ecp', usn: 'uuid:roku:ecp:X0MOCKA004' } },
      { ip: '192.168.1.99', headers: { st: 'roku:ecp' } },
    ];
    const expected = { id: 'x0mocka004', brand: 'roku', name: 'Bed & Breakfast', model: '55S20', ip: TV_IP };
    expect(await search('roku')).toEqual([expected]);
    expect(await rig.providers.roku.probe(TV_IP, never())).toEqual(expected);
    expect(await rig.providers.roku.probe('192.168.1.99', never())).toBeNull();
    for (const other of ['samsung', 'lg', 'androidtv', 'firetv'] as const) expect(await rig.providers[other].probe(TV_IP, never())).toBeNull();
  });

  it('adding it sends no key and asks nothing', async () => {
    const { mock, secret } = await paired('roku');
    expect(JSON.parse(secret)).toEqual({ macs: ['d4:ab:cd:00:00:01'] });
    expect(mock.tv.requests.filter((r: string) => r.startsWith('POST'))).toEqual([]);
  });
  it('knows no address for waking a Roku that says it does not listen', async () => {
    expect(JSON.parse((await paired('roku', { wol: false })).secret)).toEqual({ macs: [] });
  });

  it('a Roku TV: every key it shows, by the names of the Roku page; no numbers', async () => {
    const { mock, join } = await paired('roku');
    const c = await join();
    await pressAll(c);
    expect(mock.tv.keys).toEqual([
      'PowerOff', 'Up', 'Down', 'Left', 'Right', 'Select', 'Back', 'Home', 'Info', 'VolumeUp', 'VolumeDown', 'VolumeMute', 'ChannelUp', 'ChannelDown', 'Rev', 'Play', 'Fwd',
    ]);
    expect(has(c, 'num1')).toEqual([false]);
    // In standby it still answers: the same button turns it on.
    await c.press('power');
    expect(mock.tv.on).toBe(true);
  });
  it('a player shows power, volume and channels only as far as it has them', async () => {
    const asked = ['power', 'volumeUp', 'mute', 'channelUp', 'menu', 'ok'] as const;
    const { mock, join } = await paired('roku', { tv: false });
    expect(has(await join(), ...asked)).toEqual([false, false, false, false, true, true]);
    mock.q.volume = true;
    expect(has(await join(), ...asked)).toEqual([false, true, true, false, true, true]);
    mock.q.power = true;
    expect(has(await join(), ...asked)).toEqual([true, true, true, false, true, true]);
  });

  it('types in order, one request at a time, Vietnamese, symbols and emoji included', async () => {
    const { mock, join } = await paired('roku', { jitterMs: 12 });
    const c = await join();
    await mock.openBox('');
    const text = "Phở + 100%? & #/'🍜";
    // Typed as separate marks by some keyboards: still one character each.
    expect(await c.sendText(text.normalize('NFD') + '\n')).toBe('unknown');
    expect(mock.tv.box).toBe(text);
    await c.deleteChar();
    expect(mock.tv.box).toBe(text.slice(0, -2));
    await c.enter();
    expect(mock.tv.keys).toEqual(['(enter)']);
    expect(mock.tv.together).toBe(1);
  });

  it('lists its own apps and opens them', async () => {
    const { mock, join } = await paired('roku');
    const c = await join();
    expect(c.features.apps).toBe('list');
    expect((await c.listApps()).map((a) => a.name)).toEqual(['Blu-ray & DVD', 'Netflix', 'YouTube']);
    expect(await c.openApp((await c.listApps())[0]!)).toBe(true);
    expect(await c.openApp({ id: '1', name: 'Gone' })).toBe(false);
    expect(mock.tv.opened).toEqual(['tvinput.hdmi1']);
  });
  it('does not tell its apps: the popular ones', async () => {
    const { join } = await paired('roku', { apps: false });
    const c = await join();
    expect(c.features.apps).toBe('popular');
    expect(await c.openApp((await c.listApps()).find((a) => a.name === 'Netflix')!)).toBe(true);
    expect(await c.openApp((await c.listApps()).find((a) => a.name === 'Plex')!)).toBe(false);
  });

  it.each([401, 403])('"Control by mobile apps" keeps phones out (%s): said before the first key', async (refusal) => {
    const { mock, device, join } = await paired('roku');
    Object.assign(mock.q, { limited: true, refusal });
    await expect(rig.providers.roku.pair(device, nobody, never())).rejects.toMatchObject({ code: 'blocked' });
    await expect(join()).rejects.toMatchObject({ code: 'blocked' });
    expect(mock.tv.requests.filter((r: string) => r.startsWith('POST'))).toEqual([]);
  });
  it('a Roku that shows it only when a key comes; a key it lacks is not that', async () => {
    const { mock, join } = await paired('roku', { quiet: true, refusal: 404 });
    const c = await join();
    mock.q.limited = true;
    await expect(c.press('channelUp')).rejects.toMatchObject({ code: 'unknown' });
    await expect(c.press('up')).rejects.toMatchObject({ code: 'blocked' });
    mock.q.limited = false;
    await c.press('up');
    expect(mock.tv.keys).toEqual(['Up']);
  });

  it('gone: the next key says so', async () => {
    const { mock, join } = await paired('roku');
    const c = await join();
    const heard: boolean[] = [];
    c.subscribe((on) => heard.push(on));
    await mock.off();
    await expect(c.press('up')).rejects.toMatchObject({ code: 'unreachable' });
    expect(heard).toEqual([false]);
    await expect(join()).rejects.toMatchObject({ code: 'unreachable' });
  });
  it('gone while nobody presses: noticed by itself, after the second miss', async () => {
    const { mock, join } = await paired('roku');
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'Date'] });
    const c = await join();
    const heard: boolean[] = [];
    c.subscribe((on) => heard.push(on));
    jest.advanceTimersByTime(LOOK_EVERY_MS);
    await sleep(50);
    await mock.off();
    jest.advanceTimersByTime(LOOK_EVERY_MS);
    await sleep(50);
    expect(heard).toEqual([]);
    jest.advanceTimersByTime(LOOK_EVERY_MS);
    await eventually(() => heard.length === 1);
    expect(heard).toEqual([false]);
  });
  it('Q3c-02: a Roku that went is noticed within 15 s, as Samsung, LG and Android TV are', () => {
    const ASK_MS = 3000;
    expect(2 * LOOK_EVERY_MS + ASK_MS).toBeLessThanOrEqual(15_000);
  });
  it('another Roku at the same address gets no keys', async () => {
    const { mock, join } = await paired('roku');
    mock.q.serial = 'ANOTHER';
    await expect(join()).rejects.toMatchObject({ code: 'unreachable' });
  });
  it('an error never carries what was typed', async () => {
    const { mock, join } = await paired('roku');
    const c = await join();
    await mock.off();
    const e = await c.sendText('s').catch((x: Error) => x);
    expect(String(e) + JSON.stringify(e)).not.toMatch(/Lit_|keypress|192\.168/);
  });
});

describe('firetv', () => {
  const announce = (mock: MockTv, more: Record<string, string> = {}) =>
    (rig.net.ssdp = [
      { ip: TV_IP, headers: { st: 'urn:dial-multiscreen-org:service:dial:1', usn: `uuid:${mock.uuid}::urn:x`, location: `http://${TV_IP}:60000/dd.xml`, wakeup: 'MAC=00:11:22:33:44:55;Timeout=20', ...more } },
      // A TV of another maker answers the same question.
      { ip: '192.168.1.60', headers: { st: 'urn:dial-multiscreen-org:service:dial:1', usn: 'uuid:samsung::urn:x', location: 'http://192.168.1.60:9197/dmr' } },
    ]);

  it('is found by search and by address; a TV of another maker is not', async () => {
    const mock = await rig.start('firetv');
    announce(mock);
    const expected = { id: mock.uuid, brand: 'firetv', name: "Mom's Fire TV", ip: TV_IP };
    expect(await search('firetv')).toEqual([expected]);
    expect(await rig.providers.firetv.probe(TV_IP, never())).toEqual(expected);
    expect(await rig.providers.firetv.probe('192.168.1.60', never())).toBeNull();
    for (const other of ['samsung', 'lg', 'androidtv', 'roku'] as const) expect(await rig.providers[other].probe(TV_IP, never())).toBeNull();
    expect([mock.tv.codes, mock.tv.dials]).toEqual([0, 0]);
  });
  it('on an iPhone: by Bonjour', async () => {
    await rig.start('firetv');
    rig.net.ssdpAvailable = false;
    rig.net.mdns = [{ name: 'amzn.dmgr:ABC', type: '_amzn-wplay._tcp', ip: TV_IP, port: 53315, txt: { n: 'Kitchen', u: 'ABC', c: '00:11:22:33:44:55' } }];
    expect(await search('firetv')).toEqual([{ id: 'abc', brand: 'firetv', name: 'Kitchen', ip: TV_IP }]);
  });

  it('pairs with the four digits on the TV, under the name TVBeam', async () => {
    const mock = await rig.start('firetv', { okFirst: 1 });
    announce(mock);
    const device = (await rig.providers.firetv.probe(TV_IP, never()))!;
    const asked: unknown[] = [];
    const reader = person(mock);
    const ui: PairingUi = { onPrompt: () => {}, askCode: (wrong, code) => (asked.push([wrong, code]), reader.askCode(wrong, code)) };
    const secret = JSON.parse(await rig.providers.firetv.pair(device, ui, never()));
    expect(asked).toEqual([[false, { length: 4, digitsOnly: true }]]);
    expect(secret).toMatchObject({ tls: true, pin: expect.stringMatching(/^[0-9a-f]{64}$/), token: expect.any(String), macs: ['00:11:22:33:44:55'] });
    expect([mock.tv.clientName, mock.tv.codes]).toEqual(['TVBeam', 1]);
    await eventually(() => rig.native.openLinks() === 0);
  });
  it('two different wake addresses for one TV: neither is kept', async () => {
    const mock = await rig.start('firetv');
    const [one] = announce(mock);
    rig.net.ssdp = [one!, { ip: TV_IP, headers: { ...one!.headers, wakeup: 'MAC=66:66:66:66:66:66' } }];
    const device = (await rig.providers.firetv.probe(TV_IP, never()))!;
    expect(JSON.parse(await rig.providers.firetv.pair(device, person(mock), never())).macs).toEqual([]);
  });
  it.each(['ok', 'words', 'word', 'status'])('a wrong code, said as "%s": asks again, keeps nothing wrong', async (wrong) => {
    const mock = await rig.start('firetv', { wrong });
    const device: RemoteDevice = { id: 'x', brand: 'firetv', name: 'x', ip: TV_IP };
    let typed = 0;
    const asked: boolean[] = [];
    const ui: PairingUi = {
      onPrompt: () => {},
      // First a slip of the finger, then four wrong digits, then the right ones.
      askCode: async (again) => (asked.push(again), ['12', mock.tv.code === '0000' ? '1111' : '0000'][typed++] ?? mock.tv.code),
    };
    const secret = await rig.providers.firetv.pair(device, ui, never());
    expect(asked).toEqual([false, true, true]);
    await (await rig.providers.firetv.connect(device, secret, never())).close();
  }, 10_000);
  it('pairs with a TV that had gone idle', async () => {
    const mock = await rig.start('firetv');
    mock.idle!();
    await expect(rig.providers.firetv.pair({ id: 'x', brand: 'firetv', name: 'x', ip: TV_IP }, person(mock), never())).resolves.toContain('token');
    expect(mock.tv.dials).toBe(1);
  });
  it('leaving while the code is on the TV cancels at once', async () => {
    const mock = await rig.start('firetv');
    const leave = new AbortController();
    const pairing = rig.providers.firetv.pair({ id: 'x', brand: 'firetv', name: 'x', ip: TV_IP }, { onPrompt: () => {}, askCode: () => new Promise(() => {}) }, leave.signal);
    await eventually(() => mock.tv.codes === 1);
    leave.abort();
    await expect(pairing).rejects.toMatchObject({ code: 'cancelled' });
    await eventually(() => rig.native.openLinks() === 0);
  });

  it('every key it shows; no channels, no numbers, no text, no apps', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    await pressAll(c);
    expect(mock.tv.keys).toEqual(['sleep', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'select', 'back', 'home', 'menu', 'volume_up', 'volume_down', 'mute']);
    expect(mock.tv.media).toEqual(['scan:back', 'play', 'scan:forward']);
    expect(has(c, 'channelUp', 'num0')).toEqual([false, false]);
    expect(c.features).toMatchObject({ text: 'none', apps: 'none' });
    // Each press was let go again after the time that moves exactly one place.
    expect(mock.tv.presses).toHaveLength(5);
    for (const ms of mock.tv.presses) {
      expect(ms).toBeGreaterThanOrEqual(215);
      expect(ms).toBeLessThan(500);
    }
    expect(mock.tv.held).toBeNull();
  });
  it('one connection serves them all; a TV that hangs up after each answer works too', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    const before = mock.tv.connections;
    for (let i = 0; i < 4; i++) await c.press('home');
    expect(mock.tv.connections).toBe(before);
    // It let go of the waiting connection meanwhile: the key is neither lost nor sent twice.
    mock.cut();
    await sleep(30);
    await c.press('back');
    mock.q.keepAlive = false;
    await c.press('home');
    await c.press('menu');
    expect(mock.tv.keys).toEqual(['home', 'home', 'home', 'home', 'back', 'home', 'menu']);
    // A lost connection is not an idle TV.
    expect(mock.tv.dials).toBe(0);
  });
  it('an arrow held: whole presses without a hold, at most every 220 ms', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    const from = Date.now();
    for (let i = 0; i < 5; i++) await c.press('down');
    expect(Date.now() - from).toBeGreaterThan(220 * 4);
    expect(mock.tv.keys).toEqual(Array(5).fill('dpad_down'));
    expect(mock.tv.presses).toHaveLength(1);
    await c.press('up');
    expect(mock.tv.presses).toHaveLength(2);
  });
  it('the screen closes in the middle of a press: the key is still let go', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    const press = c.press('right');
    await eventually(() => mock.tv.held === 'dpad_right');
    c.close();
    await press;
    expect([mock.tv.held, mock.tv.keys]).toEqual([null, ['dpad_right']]);
    await eventually(() => rig.native.openLinks() === 0);
    await expect(c.press('up')).rejects.toMatchObject({ code: 'unreachable' });
  });
  it('a stick without a say over the volume: no volume, no mute; remembered for when it is idle', async () => {
    const { mock, secret, join } = await paired('firetv', { volume: false });
    expect(has(await join(), 'volumeUp', 'volumeDown', 'mute', 'power')).toEqual([false, false, false, true]);
    expect(rig.renewed).toHaveLength(1);
    expect(JSON.parse(rig.renewed[0]!)).toEqual({ ...JSON.parse(secret), noVolume: true });
    mock.idle!();
    expect(has(await join(rig.renewed[0]), 'volumeUp')).toEqual([false]);
  });

  it.each(['refused', 'silent'] as const)('idle (%s): opening the remote wakes nothing, the first key does, and arrives', async (how) => {
    const { mock, join } = await paired('firetv');
    mock.q.volume = false;
    mock.idle!(how);
    const c = await join();
    expect(mock.tv.dials).toBe(0);
    const heard: boolean[] = [];
    c.subscribe((on) => heard.push(on));
    await c.press('down');
    expect([mock.tv.dials, mock.tv.keys, mock.tv.held]).toEqual([1, ['dpad_down'], null]);
    // Now it could be asked what it has.
    expect(heard).toEqual([true]);
    expect(has(c, 'volumeUp')).toEqual([false]);
  });
  it('the power key: to sleep, then awake; on an idle TV it only wakes', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    await c.press('power');
    expect(mock.tv.dark).toBe(true);
    await c.press('power');
    expect([mock.tv.dark, mock.tv.keys, mock.tv.dials]).toEqual([false, ['sleep', 'home'], 1]);
    mock.idle!();
    await c.press('power');
    expect([mock.tv.idle, mock.tv.keys.length]).toEqual([null, 2]);
  });
  it('its service does not start: out of reach, and stays so until it answers', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    const heard: boolean[] = [];
    c.subscribe((on) => heard.push(on));
    mock.q.wakes = false;
    mock.idle!();
    await expect(c.press('up')).rejects.toMatchObject({ code: 'unreachable' });
    expect(heard).toEqual([false]);
    await expect(join()).rejects.toMatchObject({ code: 'unreachable' });
    await mock.awake!();
    await (await join()).press('up');
  }, 10_000);
  it('in deep sleep, and unplugged: out of reach', async () => {
    const { mock, join } = await paired('firetv', { dialSleeps: true });
    mock.idle!();
    await expect(join()).rejects.toMatchObject({ code: 'unreachable' });
    await mock.off();
    await expect(join()).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('another certificate: pair again, and the token is not shown to it', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    await mock.newCertificate();
    const before = mock.tv.received;
    await expect(c.press('up')).rejects.toMatchObject({ code: 'notPaired' });
    await expect(join()).rejects.toMatchObject({ code: 'notPaired' });
    expect(mock.tv.received).toBe(before);
  });
  it('the TV forgot this phone; the kept secret is broken', async () => {
    const { mock, join } = await paired('firetv');
    const c = await join();
    mock.forgetPhones();
    await expect(c.press('up')).rejects.toMatchObject({ code: 'notPaired' });
    await expect(join()).rejects.toMatchObject({ code: 'notPaired' });
    await expect(join('{}')).rejects.toMatchObject({ code: 'notPaired' });
    await expect(join('{broken')).rejects.toMatchObject({ code: 'notPaired' });
  });
});

describe('http over a pinned link', () => {
  const answers = (...parts: string[]) => {
    const { wire } = rig.deps;
    const sent: string[] = [];
    let closed = 0;
    const pins: (string | null)[] = [];
    const fake = {
      ...wire,
      open: async ({ tls }: { tls: { pin: string | null } | null }) => {
        pins.push(tls!.pin);
        return {
          certificate: null, fingerprint: 'f1', close: () => void closed++,
          write: async (b: Uint8Array) => void sent.push(Buffer.from(b).toString()),
          read: async () => (parts.length ? new Uint8Array(Buffer.from(parts.shift()!)) : null),
        };
      },
    };
    return { http: new PinnedHttp(fake as typeof wire, TV_IP, 8080, null), sent, pins, closed: () => closed };
  };
  const get = (h: PinnedHttp) => h.request('GET', '/a', { K: 'v' }, null, 500);

  it('reads an answer that comes in pieces, with a length, in chunks, or until the end', async () => {
    expect(await get(answers('HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 2', '00 OK\r\ncontent-length:  3 \r', '\n\r\na', 'bc').http)).toEqual({ status: 200, body: 'abc' });
    expect(await get(answers('HTTP/1.1 201 x\r\nTransfer-Encoding: Chunked\r\n\r\n2\r\nab\r\n1;x=y\r\nc\r', '\n0\r\nTrailer: 1\r\n\r\n').http)).toEqual({ status: 201, body: 'abc' });
    expect(await get(answers('HTTP/1.0 200 OK\r\n\r\nab', 'c').http)).toEqual({ status: 200, body: 'abc' });
    expect(await get(answers('HTTP/1.1 204 No Content\r\n\r\n').http)).toEqual({ status: 204, body: '' });
  });
  it('sends what it should, and shows the first certificate to every later link', async () => {
    const a = answers('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 0\r\n\r\n', 'HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n');
    await a.http.request('POST', '/p', { K: 'v' }, '{"ê":1}', 500);
    await get(a.http);
    expect(a.sent).toEqual([`POST /p HTTP/1.1\r\nHost: ${TV_IP}:8080\r\nK: v\r\nContent-Length: 8\r\n\r\n{"ê":1}`, `GET /a HTTP/1.1\r\nHost: ${TV_IP}:8080\r\nK: v\r\n\r\n`]);
    expect(a.pins).toEqual([null, 'f1']);
  });
  it.each(['', 'nonsense\r\n\r\n', 'HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nshort', 'HTTP/1.1 200 OK\r\nContent-Length: 99999999\r\n\r\n', 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n'])(
    'a broken answer is an error, once: %j',
    async (text) => {
      const a = answers(...(text ? [text] : []));
      await expect(get(a.http)).rejects.toMatchObject({ kind: 'closed' });
      expect([a.sent.length, a.closed()]).toEqual([1, 1]);
    },
  );
  it('an answer cut in the middle on a kept link is not asked for twice', async () => {
    const a = answers('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n', 'HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n');
    await get(a.http);
    await expect(get(a.http)).rejects.toMatchObject({ kind: 'closed' });
    expect(a.sent).toHaveLength(2);
  });
});

describe('one switch for each maker', () => {
  it('off = not there at all; the others stay', async () => {
    expect(remoteBrands()).toEqual(['samsung', 'lg', 'androidtv', 'roku', 'firetv']);
    const on = { samsung: true, lg: true, androidtv: true, roku: false, firetv: true };
    expect(remoteBrands(on)).toEqual(['samsung', 'lg', 'androidtv', 'firetv']);
    expect(createProviders(rig.deps, on).map((p) => p.brand)).toEqual(['samsung', 'lg', 'androidtv', 'firetv']);
  });
});
