/** @jest-environment node */
/** Every maker against its mock TV (qa/mocks) over real sockets. This proves what TVBeam sends, not that a real TV takes it. */
import { eventually, makeRig, never, person, sleep, TV_IP, type MockTv, type Rig } from '../testing/harness';
import { REMOTE_KEYS, type RemoteApp, type RemoteBrand, type RemoteConnection, type RemoteDevice } from '../types';

let rig: Rig;
const open: RemoteConnection[] = [];
beforeEach(() => (rig = makeRig()));
afterEach(async () => {
  open.splice(0).forEach((c) => c.close());
  await rig.stop();
});

async function found(brand: RemoteBrand): Promise<RemoteDevice> {
  const d = await rig.providers[brand].probe(TV_IP, never());
  if (!d) throw new Error('not found');
  return d;
}
async function paired(brand: RemoteBrand, quirks?: Record<string, unknown>) {
  const mock = await rig.start(brand, quirks);
  const device = await found(brand);
  const secret = await rig.providers[brand].pair(device, person(mock), never());
  const join = async (s = secret) => {
    const c = await rig.providers[brand].connect(device, s, never());
    open.push(c);
    return c;
  };
  return { mock, device, secret, join };
}
/** Roku and Fire TV work differently enough to have their own file. */
const BRANDS: RemoteBrand[] = ['samsung', 'lg', 'androidtv'];
const ALL: RemoteBrand[] = [...BRANDS, 'roku', 'firetv'];
const pressed = (brand: RemoteBrand, m: MockTv) => m.tv[brand === 'lg' ? 'buttons' : 'keys'] as unknown[];

describe.each(BRANDS)('%s', (brand) => {
  it('is found by its address, and is nobody else', async () => {
    const mock = await rig.start(brand);
    const d = await found(brand);
    expect(d).toMatchObject({ brand, ip: TV_IP });
    for (const other of ALL) if (other !== brand) expect(await rig.providers[other].probe(TV_IP, never())).toBeNull();
    expect(await rig.providers[brand].probe('192.168.1.99', never())).toBeNull();
    // Looking must not put a question or a code on the TV.
    expect(mock.tv.prompts ?? mock.tv.codes).toBe(0);
  });

  it('pairs under the name TVBeam, then connects without asking again', async () => {
    const { mock, secret, join } = await paired(brand);
    const asked = mock.tv.prompts ?? mock.tv.codes;
    expect(asked).toBe(1);
    expect(mock.tv.clientName ?? mock.tv.manifest.localizedAppNames['']).toBe('TVBeam');
    expect(JSON.parse(secret).pin).toMatch(/^[0-9a-f]{64}$/);
    const c = await join();
    await c.press('up');
    await eventually(() => pressed(brand, mock).length === 1);
    expect(mock.tv.prompts ?? mock.tv.codes).toBe(1);
  });

  it('sends every key it shows', async () => {
    const { mock, join } = await paired(brand);
    const c = await join();
    expect([...c.features.keys].sort()).toEqual([...REMOTE_KEYS].sort());
    for (const key of REMOTE_KEYS) await c.press(key);
    if (brand === 'samsung') {
      await eventually(() => mock.tv.keys.length === REMOTE_KEYS.length);
      expect(mock.tv.keys).toEqual([
        'KEY_POWER', 'KEY_UP', 'KEY_DOWN', 'KEY_LEFT', 'KEY_RIGHT', 'KEY_ENTER', 'KEY_RETURN', 'KEY_HOME', 'KEY_MENU', 'KEY_VOLUP', 'KEY_VOLDOWN', 'KEY_MUTE',
        'KEY_CHUP', 'KEY_CHDOWN', 'KEY_REWIND', 'KEY_PAUSE', 'KEY_FF', 'KEY_0', 'KEY_1', 'KEY_2', 'KEY_3', 'KEY_4', 'KEY_5', 'KEY_6', 'KEY_7', 'KEY_8', 'KEY_9',
      ]);
    } else if (brand === 'androidtv') {
      await eventually(() => mock.tv.keys.length === REMOTE_KEYS.length);
      expect(mock.tv.keys).toEqual([26, 19, 20, 21, 22, 23, 4, 3, 82, 24, 25, 164, 166, 167, 89, 85, 90, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
      expect(mock.tv.faults).toEqual([]);
    } else {
      expect(mock.tv.buttons).toEqual(['UP', 'DOWN', 'LEFT', 'RIGHT', 'CLICK', 'BACK', 'HOME', 'MENU', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
      const asked = mock.tv.requests as string[];
      for (const uri of ['system/turnOff', 'audio/volumeUp', 'audio/volumeDown', 'tv/channelUp', 'tv/channelDown', 'media.controls/rewind', 'media.controls/pause', 'media.controls/fastForward']) {
        expect(asked.filter((u) => u === uri)).toHaveLength(1);
      }
      expect(mock.tv).toMatchObject({ muted: true, volume: 10, on: false });
    }
  });

  it('types Vietnamese and emoji into the open box, adds, deletes one, confirms', async () => {
    const { mock, join } = await paired(brand);
    const c = await join();
    await mock.openBox('');
    expect(await c.sendText('Phở Hà Nội')).toBe(brand === 'lg' ? 'sent' : 'unknown');
    await c.sendText(' 🍜ệ');
    const box = () => (typeof mock.tv.box === 'string' ? mock.tv.box : mock.tv.box?.text);
    await eventually(() => box() === 'Phở Hà Nội 🍜ệ');
    await c.deleteChar();
    await eventually(() => box() === 'Phở Hà Nội 🍜');
    await c.deleteChar();
    await eventually(() => box() === 'Phở Hà Nội ');
    await c.enter();
    await eventually(() => pressed(brand, mock).some((k) => k === '(done)' || k === '(enter)' || k === 66));
  });

  it('opens an app the TV has', async () => {
    const { mock, join } = await paired(brand);
    const c = await join();
    if (brand !== 'androidtv') await eventually(() => c.features.apps === 'list');
    const netflix = (await c.listApps()).find((a) => a.name === 'Netflix')!;
    expect(await c.openApp(netflix)).toBe(true);
    await eventually(() => mock.tv.opened.length === 1);
    expect(mock.tv.opened[0]).toMatch(/netflix|3201907018807/);
  });

  it('asks to pair again when the TV shows another certificate, and tells it nothing', async () => {
    const { mock, join } = await paired(brand);
    await mock.newCertificate();
    const before = mock.tv.received;
    await expect(join()).rejects.toMatchObject({ code: 'notPaired' });
    expect(mock.tv.received).toBe(before);
  });

  it('asks to pair again when the TV forgot this phone', async () => {
    const { mock, join } = await paired(brand);
    mock.forgetPhones();
    mock.q.answer = 'deny';
    await expect(join()).rejects.toMatchObject({ code: 'notPaired' });
  });

  it('asks to pair again when the kept secret is unreadable', async () => {
    const { join } = await paired(brand);
    await expect(join('{broken')).rejects.toMatchObject({ code: 'notPaired' });
    if (brand !== 'samsung') await expect(join('{}')).rejects.toMatchObject({ code: 'notPaired' });
  });

  it('says so when the link is cut, and comes back with the same secret', async () => {
    const { mock, join } = await paired(brand);
    const c = await join();
    const heard: boolean[] = [];
    c.subscribe((on) => heard.push(on));
    mock.cut();
    await eventually(() => heard.includes(false));
    await expect(c.press('up')).rejects.toMatchObject({ code: 'unreachable' });
    const again = await join();
    await again.press('down');
    await eventually(() => pressed(brand, mock).length === 1);
  });

  it('a TV that is off is out of reach', async () => {
    const { mock, device, secret } = await paired(brand);
    await mock.off();
    await expect(rig.providers[brand].connect(device, secret, never())).rejects.toMatchObject({ code: 'unreachable' });
    await expect(rig.providers[brand].pair(device, person(mock), never())).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('closing is quiet and leaves no connection', async () => {
    const { join } = await paired(brand);
    const c = await join();
    const heard: boolean[] = [];
    await sleep(50);
    c.subscribe((on) => heard.push(on));
    c.close();
    await eventually(() => rig.native.openLinks() === 0);
    expect(heard).toEqual([]);
  });

  it('leaving while the TV waits cancels at once', async () => {
    const mock = await rig.start(brand, { answer: 'silent' });
    const device = await found(brand);
    const leave = new AbortController();
    const ui = { onPrompt: () => {}, askCode: () => new Promise<string>(() => {}) };
    const pairing = rig.providers[brand].pair(device, ui, leave.signal);
    await eventually(() => (mock.tv.prompts ?? mock.tv.codes) === 1);
    leave.abort();
    await expect(pairing).rejects.toMatchObject({ code: 'cancelled' });
    await eventually(() => rig.native.openLinks() === 0);
  });

  it('waits for a slow TV between two keys', async () => {
    if (brand === 'androidtv') return; // No receipt in its protocol: see "a busy TV" below.
    const { mock, join } = await paired(brand);
    const c = await join();
    await sleep(100);
    mock.q.slowMs = 150;
    const started = Date.now();
    for (let i = 0; i < 3; i++) await c.press('down');
    // Each key was taken before the next one left.
    expect(pressed(brand, mock)).toHaveLength(3);
    expect(Date.now() - started).toBeGreaterThan(800);
  });
});

describe('Samsung only', () => {
  it('deny, and no answer', async () => {
    const mock = await rig.start('samsung', { answer: 'deny' });
    const device = await found('samsung');
    const ui = person(mock);
    await expect(rig.providers.samsung.pair(device, ui, never())).rejects.toMatchObject({ code: 'denied' });
    expect(ui.prompts).toBe(1);
    mock.q.answer = 'timeout';
    await expect(rig.providers.samsung.pair(device, ui, never())).rejects.toMatchObject({ code: 'timeout' });
  });
  it('gives up after 30 seconds when nobody answers', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const mock = await rig.start('samsung', { answer: 'silent' });
      const device = await found('samsung');
      let error: unknown;
      void rig.providers.samsung.pair(device, person(mock), never()).catch((e: unknown) => (error = e));
      while (mock.tv.prompts === 0) await new Promise((r) => setImmediate(r));
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      await jest.advanceTimersByTimeAsync(29_000);
      expect(error).toBeUndefined();
      await jest.advanceTimersByTimeAsync(1500);
      expect(error).toMatchObject({ code: 'timeout' });
    } finally {
      jest.useRealTimers();
    }
  });
  it('a 2016 TV has no token and no TLS', async () => {
    const { mock, secret, join } = await paired('samsung', { tokens: false });
    expect(JSON.parse(secret)).toEqual({ tls: false, macs: ['aa:bb:cc:00:11:22'] });
    await (await join()).press('home');
    await eventually(() => mock.tv.keys.length === 1);
  });
  it('keeps the new token when the TV gives one', async () => {
    const { mock, secret, join } = await paired('samsung');
    mock.forgetPhones();
    await join();
    expect(rig.renewed).toHaveLength(1);
    expect(JSON.parse(rig.renewed[0]!).token).not.toBe(JSON.parse(secret).token);
    await join(rig.renewed[0]);
    expect(rig.renewed).toHaveLength(1);
  });
  it('continues what is already in the box; knows when the keyboard closed', async () => {
    const { mock, join } = await paired('samsung');
    const c = await join();
    await c.sendText('lost'); // Nothing said yet: sent, and nothing claimed.
    await mock.openBox('đã có');
    await c.sendText(' thêm');
    await eventually(() => mock.tv.box === 'đã có thêm');
    await mock.closeBox();
    expect(await c.sendText('x')).toBe('noTextBox');
  });
  it('a TV that does not tell its apps: the popular ones; not there = false', async () => {
    const { mock, join } = await paired('samsung', { apps: false });
    const c = await join();
    expect(c.features.apps).toBe('popular');
    const apps = await c.listApps();
    expect(apps.map((a) => a.name)).toEqual(['YouTube', 'Netflix', 'Prime Video', 'Disney+', 'Spotify', 'Plex']);
    expect(await c.openApp(apps[4]!)).toBe(false);
    mock.q.rest = false;
    expect(await c.openApp(apps[4]!)).toBe(false);
    expect(await c.openApp(apps[0]!)).toBe(true);
    expect(mock.tv.opened).toEqual(['111299001912']);
  });
  it('never answers pings: keys still go, nothing hangs', async () => {
    const { mock, join } = await paired('samsung', { noPong: true });
    const c = await join();
    const started = Date.now();
    await c.press('up');
    await c.press('up');
    expect(Date.now() - started).toBeLessThan(1000);
    await eventually(() => mock.tv.keys.length === 2);
  });
  it('is found by both searches once; a TV with remote access switched off is not offered', async () => {
    await rig.start('samsung');
    rig.net.mdns = [{ name: 'x', type: '_samsungmsf._tcp', ip: TV_IP, port: 8001, txt: {} }];
    rig.net.ssdp = [{ ip: TV_IP, headers: { st: 'urn:samsung.com:device:RemoteControlReceiver:1' } }];
    const list: RemoteDevice[] = [];
    const end = new AbortController();
    const searching = rig.providers.samsung.discover((d) => list.push(d), end.signal);
    await eventually(() => list.length > 0);
    await sleep(50);
    end.abort();
    await searching;
    expect(list).toEqual([{ id: 'uuid:0000-mock-samsung', brand: 'samsung', name: 'Samsung Q60', model: 'QE55Q60', ip: TV_IP }]);
    await rig.start('samsung', { remote: false });
    expect(await rig.providers.samsung.probe(TV_IP, never())).toBeNull();
    await expect(rig.providers.samsung.pair(list[0]!, person({ tv: {} } as MockTv), never())).rejects.toMatchObject({ code: 'blocked' });
  });
});

describe('LG only', () => {
  it('deny', async () => {
    const mock = await rig.start('lg', { answer: 'deny' });
    const ui = person(mock);
    await expect(rig.providers.lg.pair(await found('lg'), ui, never())).rejects.toMatchObject({ code: 'denied' });
    expect(ui.prompts).toBe(1);
  });
  it('says who it is: no signature, no maker name that is not ours', async () => {
    const { mock } = await paired('lg');
    expect(JSON.stringify(mock.tv.manifest)).not.toMatch(/signature|lge|LG Electronics/i);
  });
  it('an old TV without TLS; after its update it must be paired again', async () => {
    const { mock, secret, join } = await paired('lg', { plainOnly: true });
    expect(JSON.parse(secret)).toMatchObject({ tls: false, pin: null });
    await (await join()).press('left');
    expect(mock.tv.buttons).toEqual(['LEFT']);
    await mock.update!();
    await expect(join()).rejects.toMatchObject({ code: 'notPaired' });
  });
  it('a TV paired over TLS is never contacted without it', async () => {
    const { mock, device, secret } = await paired('lg');
    await mock.off();
    mock.q.plainOnly = true;
    await mock.on();
    const before = mock.tv.received;
    await expect(rig.providers.lg.connect(device, secret, never())).rejects.toBeTruthy();
    expect(mock.tv.received).toBe(before);
  });
  it('tells when no text box is open; a TV that cannot tell claims nothing', async () => {
    const { mock, join } = await paired('lg');
    const c = await join();
    expect(c.features.text).toBe('confirmed');
    expect(await c.sendText('x')).toBe('noTextBox');
    await mock.openBox('');
    expect(await c.sendText('x')).toBe('sent');
    c.close();
    mock.q.keyboard = false;
    const other = await join();
    expect(other.features.text).toBe('blind');
    expect(await other.sendText('y')).toBe('unknown');
  });
  it('no tuner: no channel buttons, no numbers', async () => {
    const { join } = await paired('lg', { tuner: false });
    const c = await join();
    expect([...c.features.keys].filter((k) => /channel|num/.test(k))).toEqual([]);
    expect(c.features.keys.has('playPause')).toBe(true);
  });
  it('refuses the app list: the popular ones; not there = false', async () => {
    const { mock, join } = await paired('lg', { apps: false });
    const c = await join();
    await sleep(60);
    expect(c.features.apps).toBe('popular');
    const apps = await c.listApps();
    expect(await c.openApp(apps.find((a: RemoteApp) => a.name === 'Plex')!)).toBe(false);
    expect(await c.openApp(apps.find((a: RemoteApp) => a.name === 'YouTube')!)).toBe(true);
    expect(mock.tv.opened).toEqual(['youtube.leanback.v4']);
  });
  it('is found with the name the owner gave it', async () => {
    await rig.start('lg');
    rig.net.ssdp = [
      { ip: TV_IP, headers: { st: 'urn:lge-com:service:webos-second-screen:1', usn: 'uuid:ABC-1::urn:lge-com:service:webos-second-screen:1', location: 'http://10.0.0.1/evil' } },
    ];
    const list: RemoteDevice[] = [];
    const end = new AbortController();
    const searching = rig.providers.lg.discover((d) => list.push(d), end.signal);
    await eventually(() => list.length === 1);
    end.abort();
    await searching;
    expect(list[0]).toEqual({ id: 'abc-1', brand: 'lg', name: 'LG TV', ip: TV_IP });
  });
});

describe('Android TV only', () => {
  it('a mistyped code is caught on the phone, the same code still works', async () => {
    const mock = await rig.start('androidtv');
    const ui = person(mock, ['12345', 'zzzzzz', 'ffffff']);
    await rig.providers.androidtv.pair(await found('androidtv'), ui, never());
    // 'ffffff' has one chance in 256 to look right by its first two characters.
    expect(ui.asked.slice(0, 3)).toEqual([false, true, true]);
    expect(mock.tv.codes).toBeLessThanOrEqual(2);
  });
  it('a code the TV refuses: a new one is shown and asked for', async () => {
    const mock = await rig.start('androidtv', { badSecret: 1 });
    const ui = person(mock);
    await rig.providers.androidtv.pair(await found('androidtv'), ui, never());
    expect(ui.asked).toEqual([false, true]);
    expect(mock.tv.codes).toBe(2);
  });
  it('the code was closed on the TV', async () => {
    const mock = await rig.start('androidtv');
    const ui = { onPrompt: () => {}, askCode: () => (setTimeout(() => mock.cut(), 20), new Promise<string>(() => {})) };
    await expect(rig.providers.androidtv.pair(await found('androidtv'), ui, never())).rejects.toMatchObject({ code: 'denied' });
  });
  it('lower case and spaces in the code are fine', async () => {
    const mock = await rig.start('androidtv');
    const ui = { onPrompt: () => {}, askCode: async () => `${mock.tv.code.slice(0, 3).toLowerCase()} ${mock.tv.code.slice(3).toLowerCase()}` };
    await expect(rig.providers.androidtv.pair(await found('androidtv'), ui, never())).resolves.toContain('pin');
  });
  it('works with a TV that only knows TLS 1.2, unknown phone included', async () => {
    const { mock, join } = await paired('androidtv', { tls: '1.2' });
    await (await join()).press('ok');
    await eventually(() => mock.tv.keys.length === 1);
    mock.forgetPhones();
    await expect(join()).rejects.toMatchObject({ code: 'notPaired' });
  });
  it('answers pings and stays connected; drops a TV that went silent', async () => {
    const { mock, join } = await paired('androidtv', { pingMs: 40 });
    const c = await join();
    await eventually(() => mock.tv.pongs >= 3);
    const heard: boolean[] = [];
    c.subscribe((on) => heard.push(on));
    mock.q.silent = true;
    // What was still on its way would count as a sign of life after the jump of the clock.
    await sleep(200);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now + 17_000);
    await new Promise((r) => setTimeout(r, 2200));
    clock.mockRestore();
    expect(heard).toEqual([false]);
  });
  it('a busy TV (missed its own ping) gets the next key only after a sign of life', async () => {
    const { mock, join } = await paired('androidtv', { pingMs: 100_000 });
    const c = await join();
    await sleep(50);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now + 8000);
    const key = c.press('down');
    await sleep(200);
    expect(mock.tv.keys).toEqual([]);
    void mock.openBox('');
    await key;
    clock.mockRestore();
    await eventually(() => mock.tv.keys.length === 1);
  });
  it('a box has no channel buttons; a TV without text or apps hides both', async () => {
    const { join } = await paired('androidtv', { vendor: 'Google', model: 'Chromecast', features: 1 | 2 });
    const c = await join();
    expect([...c.features.keys].filter((k) => /channel|num/.test(k))).toEqual([]);
    expect(c.features).toMatchObject({ text: 'none', apps: 'none' });
  });
  it('says no when the TV answers an app with an error', async () => {
    const { join } = await paired('androidtv', { refuseApp: true });
    const c = await join();
    expect(await c.openApp((await c.listApps())[0]!)).toBe(false);
  });
  it('is found with the name and address the TV announces', async () => {
    rig.net.mdns = [{ name: 'Living Room TV', type: '_androidtvremote2._tcp', ip: TV_IP, port: 6466, txt: { bt: 'AA:BB:CC:DD:EE:FF' } }];
    await rig.start('androidtv');
    const list: RemoteDevice[] = [];
    const end = new AbortController();
    const searching = rig.providers.androidtv.discover((d) => list.push(d), end.signal);
    end.abort();
    await searching;
    expect(list).toEqual([{ id: 'aa:bb:cc:dd:ee:ff', brand: 'androidtv', name: 'Living Room TV', ip: TV_IP }]);
    expect((await found('androidtv')).id).toBe(list[0]!.id);
  });
});
