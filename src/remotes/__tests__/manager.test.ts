/** @jest-environment node */
import { homeIp, RemoteManager, secretKey, type ManagerDeps, type RemoteStatus } from '../manager';
import { popularApps } from '../apps';
import { eventually, FakeNet, makeRig, person, sleep, TV_IP, type Rig } from '../testing/harness';
import { REMOTE_KEYS, RemoteError, type PairingUi, type RemoteConnection, type RemoteDevice, type RemoteProvider } from '../types';

const TV: RemoteDevice = { id: 'tv-1', brand: 'samsung', name: 'Bedroom Samsung', ip: '192.168.1.50' };
const SIX = { length: 6, digitsOnly: false };
const OTHER: RemoteDevice = { id: 'tv-2', brand: 'lg', name: 'Kitchen LG', ip: '192.168.1.60' };

/** A TV without a network: the test decides when it answers. */
class FakeTv {
  connects = 0;
  closed = 0;
  keys: string[] = [];
  /** Each entry is used once: an error code, or 'ok'. Then `otherwise`. */
  plan: string[] = [];
  otherwise = 'ok';
  keyMs = 0;
  found: RemoteDevice[] = [];
  addresses: string[] = [];
  tell: ((on: boolean) => void) | null = null;
  pairing: (ui: PairingUi) => Promise<string> = async () => 'secret';
  provider = (brand: RemoteDevice['brand']): RemoteProvider => ({
    brand,
    discover: async (onFound, signal) => {
      this.found.filter((d) => d.brand === brand).forEach(onFound);
      await new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
    },
    probe: async (ip) => this.found.find((d) => d.ip === ip && d.brand === brand) ?? null,
    pair: (_, ui, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new RemoteError('cancelled')));
        this.pairing(ui).then(resolve, reject);
      }),
    connect: async (device) => {
      this.connects++;
      this.addresses.push(device.ip);
      const how = this.plan.shift() ?? this.otherwise;
      if (how !== 'ok') throw new RemoteError(how as 'unreachable');
      return this.connection(device);
    },
  });
  private connection(device: RemoteDevice): RemoteConnection {
    return {
      device,
      features: { keys: new Set(REMOTE_KEYS.filter((k) => k !== 'num0')), text: 'blind', apps: 'popular' },
      subscribe: (l) => ((this.tell = l), () => (this.tell = null)),
      press: async (key) => {
        if (this.keyMs) await sleep(this.keyMs);
        this.keys.push(key);
      },
      sendText: async () => 'unknown',
      deleteChar: async () => {},
      enter: async () => {},
      listApps: async () => popularApps('samsung'),
      openApp: async () => true,
      close: () => void this.closed++,
    };
  }
}

function setup(start: { saved?: RemoteDevice[]; current?: string; net?: FakeNet } = {}) {
  const tv = new FakeTv();
  const net = start.net ?? new FakeNet();
  const rows = new Map<string, RemoteDevice>((start.saved ?? [TV, OTHER]).map((d) => [`row-${d.id}`, d]));
  const secrets = new Map<string, string>([...rows.keys()].map((id) => [secretKey(id), 'secret']));
  let current: string | null = start.current ?? 'row-tv-1';
  const woken: string[] = [];
  const deps: ManagerDeps = {
    providers: [tv.provider('samsung'), tv.provider('lg'), tv.provider('androidtv')],
    net,
    store: {
      get: (id) => rows.get(id) ?? null,
      remember: (d) => (rows.set(`row-${d.id}`, d), `row-${d.id}`),
      forget: (id) => void rows.delete(id),
      current: () => current,
      setCurrent: (id) => void (current = id),
    },
    secrets: { get: async (k) => secrets.get(k) ?? null, set: async (k, v) => void secrets.set(k, v), remove: async (k) => void secrets.delete(k) },
    wake: async (macs, ip) => void woken.push(`${macs.join()}@${ip}`),
    macsOf: (s) => (s.startsWith('mac:') ? [s.slice(4)] : []),
  };
  const m = new RemoteManager(deps);
  managers.push(m);
  return { tv, net, rows, secrets, m, deps, woken, current: () => current };
}
const managers: RemoteManager[] = [];
const status = (m: RemoteManager) => m.getSnapshot().status;
const reaches = (m: RemoteManager, s: RemoteStatus) => eventually(() => status(m) === s);
/** Lets promises run without moving the clock. */
const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

afterEach(() => {
  managers.splice(0).forEach((m) => m.dispose());
  jest.useRealTimers();
});

describe('makers apart from each other', () => {
  it('one that breaks at once, one that fails later: the others are still found', async () => {
    const { tv, m, deps } = setup();
    tv.found = [TV];
    const broken = (how: () => Promise<void>): RemoteProvider => ({ ...tv.provider('roku'), discover: how });
    (deps.providers as RemoteProvider[]).unshift(
      broken(() => {
        throw new Error('bug');
      }),
      broken(() => Promise.reject(new Error('later'))),
    );
    void m.search();
    await eventually(() => m.getSnapshot().search.found.length === 1);
    expect(m.getSnapshot().search).toMatchObject({ running: true, found: [TV] });
  });
  it('a maker that was switched off: its saved TV is not in hand, cannot be chosen or paired', async () => {
    const roku: RemoteDevice = { id: 'r', brand: 'roku', name: 'Roku', ip: '192.168.1.70' };
    const { tv, m } = setup({ saved: [TV, roku], current: 'row-r' });
    m.attach();
    expect(m.getSnapshot()).toMatchObject({ current: null, status: 'none' });
    expect(await m.findByIp('roku', roku.ip)).toBeNull();
    expect(await m.pair(roku)).toBeNull();
    m.select('row-tv-1');
    await reaches(m, 'connected');
    m.select('row-r');
    expect([m.getSnapshot().current?.id, status(m), tv.connects]).toEqual(['row-tv-1', 'connected', 1]);
  });
});

describe('connection', () => {
  it('connects only while the screen is in front and hangs up a little after', async () => {
    jest.useFakeTimers();
    const { tv, m } = setup();
    await tick();
    expect([status(m), tv.connects]).toEqual(['connecting', 0]);
    const leave = m.attach();
    await tick();
    expect(status(m)).toBe('connected');
    leave();
    const back = m.attach();
    await jest.advanceTimersByTimeAsync(5000);
    expect([tv.connects, tv.closed]).toEqual([1, 0]);
    back();
    back();
    await jest.advanceTimersByTimeAsync(5000);
    expect([status(m), tv.closed, m.getSnapshot().features]).toEqual(['connecting', 1, null]);
  });
  it('hangs up at once in the background and comes back', async () => {
    const { tv, m } = setup();
    m.attach();
    await reaches(m, 'connected');
    m.setActive(false);
    expect(tv.closed).toBe(1);
    m.setActive(true);
    await reaches(m, 'connected');
  });
  it('a TV that slept: says so, keeps trying calmly, connects by itself when it wakes', async () => {
    jest.useFakeTimers();
    const { tv, m } = setup();
    m.attach();
    await tick();
    tv.otherwise = 'unreachable';
    tv.tell!(false);
    expect(status(m)).toBe('connecting');
    await tick();
    expect(status(m)).toBe('unreachable');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tv.connects).toBeGreaterThan(5);
    expect(tv.connects).toBeLessThan(12);
    tv.otherwise = 'ok';
    await jest.advanceTimersByTimeAsync(20_000);
    expect(status(m)).toBe('connected');
  });
  it('"Try again" does not wait for its turn', async () => {
    const { tv, m } = setup();
    tv.plan = ['unreachable', 'ok'];
    m.attach();
    await reaches(m, 'unreachable');
    m.retry();
    expect(status(m)).toBe('connecting');
    await reaches(m, 'connected');
  });
  it('finds the TV at its new address', async () => {
    jest.useFakeTimers();
    const { tv, m, rows } = setup();
    tv.plan = Array(3).fill('unreachable') as string[];
    tv.found = [{ ...TV, name: 'other name', ip: '192.168.1.77' }];
    m.attach();
    await jest.advanceTimersByTimeAsync(9000);
    expect(status(m)).toBe('connected');
    expect(tv.addresses).toEqual([TV.ip, TV.ip, TV.ip, '192.168.1.77']);
    expect(rows.get('row-tv-1')).toEqual({ ...TV, ip: '192.168.1.77' });
  });
  it('stops and asks to pair when the TV no longer knows the phone', async () => {
    jest.useFakeTimers();
    const { tv, m } = setup();
    tv.otherwise = 'notPaired';
    m.attach();
    await jest.advanceTimersByTimeAsync(60_000);
    expect([status(m), tv.connects]).toEqual(['needsPairing', 1]);
  });
  it('does not reopen the question on the TV again and again', async () => {
    jest.useFakeTimers();
    const { tv, m } = setup();
    tv.otherwise = 'timeout';
    m.attach();
    await jest.advanceTimersByTimeAsync(120_000);
    expect([status(m), tv.connects]).toEqual(['needsPairing', 2]);
  });
  it('asks to pair when the phone lost the secret', async () => {
    const { tv, m, secrets } = setup();
    secrets.clear();
    m.attach();
    await reaches(m, 'needsPairing');
    expect(tv.connects).toBe(0);
  });
  it('no Wi-Fi: nothing is tried; back on it: connects; other Wi-Fi: connects anew', async () => {
    const { tv, net, m } = setup();
    m.attach();
    await reaches(m, 'connected');
    net.setWifi({ connected: false });
    expect(m.getSnapshot()).toMatchObject({ noWifi: true, status: 'unreachable', features: null });
    expect(tv.closed).toBe(1);
    m.retry();
    await sleep(20);
    expect(tv.connects).toBe(1);
    net.setWifi({ connected: true, networkId: 'home' });
    await reaches(m, 'connected');
    net.setWifi({ connected: true, networkId: 'cafe' });
    expect(tv.closed).toBe(2);
    await reaches(m, 'connected');
    expect(tv.connects).toBe(3);
  });
  it('a network without an id is not another network, and the old id is remembered', async () => {
    const { tv, net, m } = setup();
    m.attach();
    await reaches(m, 'connected');
    for (const networkId of [undefined, 'home', undefined]) net.setWifi({ connected: true, networkId });
    expect([status(m), tv.closed, tv.connects]).toEqual(['connected', 0, 1]);
    net.setWifi({ connected: true, networkId: 'cafe' });
    expect(tv.closed).toBe(1);
    await reaches(m, 'connected');
    expect(tv.connects).toBe(2);
  });
  it('Wi-Fi that comes back without an id still connects, once', async () => {
    const { tv, net, m } = setup();
    m.attach();
    await reaches(m, 'connected');
    net.setWifi({ connected: false });
    net.setWifi({ connected: true });
    await reaches(m, 'connected');
    net.setWifi({ connected: true, networkId: 'home' });
    await sleep(20);
    expect([status(m), tv.closed, tv.connects, m.getSnapshot().noWifi]).toEqual(['connected', 1, 2, false]);
  });
  it('a first answer that comes after a newer event does not win', async () => {
    const { net, m } = setup();
    m.dispose();
    let answer = (_: { connected: boolean }) => {};
    net.wifi = () => new Promise((r) => (answer = r));
    const late = setup({ net });
    net.setWifi({ connected: true, networkId: 'home' });
    answer({ connected: false });
    await sleep(5);
    expect(late.m.getSnapshot().noWifi).toBe(false);
  });
  it('changes TV, forgets one with its secret', async () => {
    const { tv, m, secrets, rows, current } = setup();
    m.attach();
    await reaches(m, 'connected');
    m.select('row-tv-2');
    expect(tv.closed).toBe(1);
    await reaches(m, 'connected');
    expect(m.getSnapshot().current?.device.name).toBe('Kitchen LG');
    expect(current()).toBe('row-tv-2');
    await m.forget('row-tv-2');
    expect(m.getSnapshot()).toMatchObject({ current: null, status: 'none' });
    expect([...secrets.keys()]).toEqual(['remote.row-tv-1']);
    expect(rows.has('row-tv-2')).toBe(false);
    expect(current()).toBeNull();
  });
  it('forgetting while it connects leaves nothing behind', async () => {
    const { tv, m } = setup();
    m.attach();
    await m.forget('row-tv-1');
    await sleep(30);
    expect([status(m), tv.closed]).toEqual(['none', tv.connects]);
  });
  it('keeps a renewed token, for its own TV only', async () => {
    const { m, secrets } = setup();
    m.attach();
    await reaches(m, 'connected');
    m.keepSecret(TV, 'new');
    m.keepSecret(OTHER, 'wrong');
    await sleep(5);
    expect(secrets.get('remote.row-tv-1')).toBe('new');
    expect(secrets.get('remote.row-tv-2')).toBe('secret');
  });
});

describe('"Turn on TV"', () => {
  const off = async () => {
    jest.useFakeTimers();
    const s = setup();
    s.secrets.set('remote.row-tv-1', 'mac:aa');
    s.tv.otherwise = 'unreachable';
    const leave = s.m.attach();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(s.m.getSnapshot()).toMatchObject({ status: 'unreachable', canWake: true, wake: null });
    const wake = () => s.m.getSnapshot().wake;
    return { ...s, leave, wake };
  };
  it('is not offered, and does nothing, without an address to wake', async () => {
    jest.useFakeTimers();
    const { tv, m, woken } = setup();
    tv.otherwise = 'unreachable';
    m.attach();
    await jest.advanceTimersByTimeAsync(3000);
    m.wake();
    expect([m.getSnapshot().canWake, m.getSnapshot().wake, woken]).toEqual([false, null, []]);
  });
  it('a TV that needs 12 seconds: "Turning on…", then the remote', async () => {
    const { tv, m, woken, wake } = await off();
    m.wake();
    expect(wake()).toEqual({ phase: 'waiting', endsAt: Date.now() + 20_000 });
    await jest.advanceTimersByTimeAsync(12_000);
    expect(wake()?.phase).toBe('waiting');
    tv.otherwise = 'ok';
    await jest.advanceTimersByTimeAsync(1600);
    expect(m.getSnapshot()).toMatchObject({ status: 'connected', wake: null });
    expect(new Set(woken)).toEqual(new Set(['aa@192.168.1.50']));
    const calls = woken.length;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(woken).toHaveLength(calls);
    expect(status(m)).toBe('connected');
  });
  it('a TV that stays off: says so after 20 seconds, still gets in later', async () => {
    const { tv, m, woken, wake } = await off();
    m.wake();
    await jest.advanceTimersByTimeAsync(19_900);
    expect(wake()?.phase).toBe('waiting');
    await jest.advanceTimersByTimeAsync(200);
    expect(wake()?.phase).toBe('failed');
    expect(status(m)).toBe('unreachable');
    expect(woken).toHaveLength(5);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(woken).toHaveLength(5);
    tv.otherwise = 'ok';
    await jest.advanceTimersByTimeAsync(15_000);
    expect(m.getSnapshot()).toMatchObject({ status: 'connected', wake: null });
  });
  it('can be asked again after it failed; "Try again" takes the message away', async () => {
    const { m, wake } = await off();
    m.wake();
    await jest.advanceTimersByTimeAsync(20_100);
    m.wake();
    expect(wake()).toEqual({ phase: 'waiting', endsAt: Date.now() + 20_000 });
    await jest.advanceTimersByTimeAsync(20_100);
    expect(wake()?.phase).toBe('failed');
    m.retry();
    expect(wake()).toBeNull();
  });
  it('a second tap changes nothing, nor does "Try again" meanwhile', async () => {
    const { tv, m, woken, wake } = await off();
    m.wake();
    const before = wake();
    const tried = tv.connects;
    await jest.advanceTimersByTimeAsync(100);
    m.wake();
    m.retry();
    m.wake();
    await tick();
    expect(wake()).toBe(before);
    expect(woken).toHaveLength(1);
    expect(tv.connects - tried).toBeLessThanOrEqual(1);
  });
  it('ends at once when the screen leaves, the app goes away, Wi-Fi is lost or another TV is chosen', async () => {
    for (const how of ['leave', 'background', 'wifi', 'select', 'forget'] as const) {
      const { m, net, woken, wake, leave } = await off();
      m.wake();
      if (how === 'leave') leave();
      else if (how === 'background') m.setActive(false);
      else if (how === 'wifi') net.setWifi({ connected: false });
      else if (how === 'select') m.select('row-tv-2');
      else void m.forget('row-tv-1');
      expect(wake()).toBeNull();
      await jest.advanceTimersByTimeAsync(25_000);
      expect([how, woken.length, wake()]).toEqual([how, 1, null]);
      m.dispose();
    }
  });
  it('silence while it starts is not "pair again"; a real refusal is', async () => {
    const { tv, m, wake } = await off();
    tv.otherwise = 'timeout';
    m.wake();
    await jest.advanceTimersByTimeAsync(10_000);
    expect([status(m), wake()?.phase]).toEqual(['unreachable', 'waiting']);
    tv.otherwise = 'notPaired';
    await jest.advanceTimersByTimeAsync(2000);
    expect([status(m), wake()]).toEqual(['needsPairing', null]);
  });
});

describe('finding', () => {
  it('one list for all makers, ends after 10 seconds', async () => {
    jest.useFakeTimers();
    const { tv, m } = setup({ saved: [], current: '' });
    tv.found = [TV, OTHER, TV];
    void m.search();
    await tick();
    expect(m.getSnapshot().search).toMatchObject({ running: true, blocked: false });
    expect(m.getSnapshot().search.found.map((d) => d.name)).toEqual(['Bedroom Samsung', 'Kitchen LG']);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(m.getSnapshot().search.running).toBe(false);
    expect(m.getSnapshot().search.found).toHaveLength(2);
  });
  it('tells a refused permission from an empty list', async () => {
    const { net, m } = setup();
    net.allowed = false;
    await m.search();
    expect(m.getSnapshot().search).toEqual({ running: false, found: [], blocked: true });
  });
  it('by address: home networks only', async () => {
    const { tv, m } = setup();
    tv.found = [TV];
    expect(await m.findByIp('samsung', ' 192.168.1.50 ')).toEqual(TV);
    expect(await m.findByIp('lg', '192.168.1.50')).toBeNull();
    expect(['8.8.8.8', '172.32.0.1', '192.168.1', '192.168.1.256', 'tv.local', '127.0.0.1', ''].map(homeIp)).toEqual(Array(7).fill(null));
    expect(['10.0.2.2', '172.16.0.1', '169.254.1.1'].map(homeIp)).toEqual(['10.0.2.2', '172.16.0.1', '169.254.1.1']);
  });
});

describe('pairing', () => {
  it('Allow: counts down, then the TV is kept, chosen and connected', async () => {
    const { tv, m, secrets, rows, current } = setup({ saved: [], current: '' });
    let allow = () => {};
    tv.pairing = (ui) => (ui.onPrompt(), new Promise((r) => (allow = () => r('token'))));
    m.attach();
    const done = m.pair(TV);
    expect(m.getSnapshot().pairing).toMatchObject({ phase: 'allow', device: TV });
    expect(m.getSnapshot().pairing!.endsAt! - Date.now()).toBeGreaterThan(29_000);
    allow();
    expect(await done).toBe('row-tv-1');
    await reaches(m, 'connected');
    expect(m.getSnapshot().pairing).toBeNull();
    expect([secrets.get('remote.row-tv-1'), rows.size, current()]).toEqual(['token', 1, 'row-tv-1']);
  });
  it('code: wrong once, then right', async () => {
    const { tv, m } = setup({ saved: [], current: '' });
    tv.pairing = async (ui) => ((await ui.askCode(false, SIX)) === 'GOOD' || (await ui.askCode(true, SIX)) === 'GOOD' ? 's' : Promise.reject(new RemoteError('denied')));
    const done = m.pair(TV);
    expect(m.getSnapshot().pairing).toMatchObject({ phase: 'code', code: SIX, wrongCode: false });
    m.submitCode('BAD');
    expect(m.getSnapshot().pairing?.phase).toBe('checking');
    m.submitCode('ignored: nobody asked');
    await eventually(() => m.getSnapshot().pairing?.phase === 'code');
    expect(m.getSnapshot().pairing?.wrongCode).toBe(true);
    m.submitCode('GOOD');
    expect(await done).toBe('row-tv-1');
  });
  it.each(['denied', 'timeout', 'unreachable', 'blocked'] as const)('%s: says so, keeps nothing, can be tried again', async (code) => {
    const { tv, m, rows, secrets } = setup({ saved: [], current: '' });
    tv.pairing = () => Promise.reject(new RemoteError(code));
    expect(await m.pair(TV)).toBeNull();
    expect(m.getSnapshot().pairing).toMatchObject({ phase: 'failed', error: code, endsAt: null });
    expect([rows.size, secrets.size]).toEqual([0, 0]);
    tv.pairing = async () => 's';
    expect(await m.pair(TV)).toBe('row-tv-1');
  });
  it('leaving cancels, and a late yes changes nothing', async () => {
    const { tv, m, rows } = setup({ saved: [], current: '' });
    let allow = () => {};
    tv.pairing = (ui) => (ui.onPrompt(), new Promise((r) => (allow = () => r('token'))));
    const done = m.pair(TV);
    m.cancelPairing();
    expect(m.getSnapshot().pairing).toBeNull();
    allow();
    expect(await done).toBeNull();
    expect(rows.size).toBe(0);
  });
});

describe('keys', () => {
  it('a tap is one key; keys the TV lacks and keys without a TV are not sent', async () => {
    const { tv, m } = setup();
    expect(await m.press('up')).toBe(false);
    m.attach();
    await reaches(m, 'connected');
    expect(await m.press('up')).toBe(true);
    expect(await m.press('num0')).toBe(false);
    expect(tv.keys).toEqual(['up']);
  });
  it('holding repeats the arrows and the volume in rhythm, stops at once; other keys act once', async () => {
    jest.useFakeTimers();
    const { tv, m } = setup();
    m.attach();
    await tick();
    m.holdStart('down');
    await tick();
    expect(tv.keys).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(399);
    expect(tv.keys).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(601);
    const sent = tv.keys.length;
    expect(sent).toBeGreaterThanOrEqual(5);
    expect(sent).toBeLessThanOrEqual(7);
    m.holdEnd();
    await jest.advanceTimersByTimeAsync(2000);
    expect(tv.keys).toHaveLength(sent);
    tv.keys = [];
    m.holdStart('power');
    await jest.advanceTimersByTimeAsync(2000);
    expect(tv.keys).toEqual(['power']);
  });
  it('a slow TV is asked again only when it has taken the last key', async () => {
    jest.useFakeTimers();
    const { tv, m } = setup();
    tv.keyMs = 700;
    m.attach();
    await tick();
    m.holdStart('right');
    await jest.advanceTimersByTimeAsync(3600);
    expect(tv.keys).toHaveLength(5);
    m.holdEnd();
    await jest.advanceTimersByTimeAsync(5000);
    // The one on its way when the finger left, no more.
    expect(tv.keys.length).toBeLessThanOrEqual(6);
  });
  it('fast tapping on a slow TV does not pile up', async () => {
    const { tv, m } = setup();
    tv.keyMs = 60;
    m.attach();
    await reaches(m, 'connected');
    const sent = await Promise.all(Array.from({ length: 10 }, () => m.press('up')));
    expect(sent.filter(Boolean)).toHaveLength(3);
    expect(await m.press('up')).toBe(true);
  });
  it('a held key stops when the link drops, the screen leaves or another TV is chosen', async () => {
    const { tv, m } = setup();
    const leave = m.attach();
    await reaches(m, 'connected');
    for (const stop of [() => tv.tell!(false), () => m.select('row-tv-2'), leave]) {
      m.holdStart('up');
      stop();
      await sleep(10);
      tv.keys = [];
      await sleep(500);
      expect(tv.keys).toEqual([]);
      if (stop !== leave) await reaches(m, 'connected');
    }
  });
});

describe('with a mock TV behind it', () => {
  let rig: Rig;
  beforeEach(() => (rig = makeRig()));
  afterEach(() => rig.stop());
  const build = () => {
    const rows = new Map<string, RemoteDevice>();
    const secrets = new Map<string, string>();
    let current: string | null = null;
    const m = new RemoteManager({
      providers: Object.values(rig.providers),
      net: rig.net,
      store: {
        get: (id) => rows.get(id) ?? null, remember: (d) => (rows.set('1', d), '1'), forget: (id) => void rows.delete(id),
        current: () => current, setCurrent: (id) => void (current = id),
      },
      secrets: { get: async (k) => secrets.get(k) ?? null, set: async (k, v) => void secrets.set(k, v), remove: async (k) => void secrets.delete(k) },
      wake: rig.deps.wire.wake,
      macsOf: (s) => (JSON.parse(s) as { macs?: string[] }).macs ?? [],
    });
    rig.deps.onSecret = (d, s) => m.keepSecret(d, s);
    managers.push(m);
    return m;
  };

  it.each(['samsung', 'lg', 'androidtv'] as const)('%s: by address, pair, use, the TV sleeps and wakes', async (brand) => {
    const mock = await rig.start(brand);
    const m = build();
    m.attach();
    const device = await m.findByIp(brand, TV_IP);
    const reader = person(mock);
    const watch = m.subscribe(() => {
      if (m.getSnapshot().pairing?.phase === 'code') void reader.askCode(false, m.getSnapshot().pairing!.code!).then((c) => m.submitCode(c));
    });
    expect(await m.pair(device!)).toBe('1');
    watch();
    await reaches(m, 'connected');
    expect(await m.press('home')).toBe(true);
    await mock.off();
    await reaches(m, 'unreachable');
    await mock.on();
    await eventually(() => status(m) === 'connected', 6000);
    await m.press('back');
    const keys = () => (mock.tv.keys ?? mock.tv.buttons) as unknown[];
    await eventually(() => keys().length === 2);
    await mock.newCertificate();
    await eventually(() => status(m) === 'needsPairing', 6000);
  });
  it('Roku: added without a code; its setting is switched off and on again', async () => {
    const mock = await rig.start('roku');
    const m = build();
    m.attach();
    const device = (await m.findByIp('roku', TV_IP))!;
    mock.q.limited = true;
    expect(await m.pair(device)).toBeNull();
    expect(m.getSnapshot().pairing).toMatchObject({ phase: 'failed', error: 'blocked' });
    mock.q.limited = false;
    expect(await m.pair(device)).toBe('1');
    await reaches(m, 'connected');
    expect(m.getSnapshot().canWake).toBe(true);
    expect(await m.press('menu')).toBe(true);
    mock.q.limited = true;
    expect(await m.press('up')).toBe(false);
    expect([status(m), m.getSnapshot().features]).toEqual(['blocked', null]);
    // The guide stays: it does not go on asking by itself, and "Turn on TV" has no place here.
    const asked = mock.tv.received as number;
    m.wake();
    await sleep(1500);
    expect([mock.tv.received, status(m), m.getSnapshot().wake]).toEqual([asked, 'blocked', null]);
    m.retry();
    await eventually(() => mock.tv.received > asked);
    await reaches(m, 'blocked');
    mock.q.limited = false;
    m.retry();
    await reaches(m, 'connected');
    await m.press('home');
    expect(mock.tv.keys).toEqual(['Info', 'Home']);
  });
  it('Fire TV: four boxes, use, held arrow, other certificate', async () => {
    const mock = await rig.start('firetv');
    const m = build();
    m.attach();
    const pairing = m.pair({ id: 'f', brand: 'firetv', name: 'Fire TV', ip: TV_IP });
    await eventually(() => m.getSnapshot().pairing?.phase === 'code');
    expect(m.getSnapshot().pairing).toMatchObject({ code: { length: 4, digitsOnly: true }, wrongCode: false });
    m.submitCode(mock.tv.code);
    expect(await pairing).toBe('1');
    await reaches(m, 'connected');
    m.holdStart('down');
    await sleep(1500);
    m.holdEnd();
    const moved = mock.tv.keys.length as number;
    expect(moved).toBeGreaterThanOrEqual(4);
    expect(moved).toBeLessThanOrEqual(7);
    await sleep(500);
    expect(mock.tv.keys.length - moved).toBeLessThanOrEqual(1);
    expect([mock.tv.held, mock.tv.runaway]).toEqual([null, 0]);
    await mock.newCertificate();
    await m.press('home');
    await reaches(m, 'needsPairing');
  });
  it('"Turn on TV" with a Samsung that starts 12 seconds after the call', async () => {
    const mock = await rig.start('samsung');
    const m = build();
    m.attach();
    await m.pair((await m.findByIp('samsung', TV_IP))!);
    await reaches(m, 'connected');
    await mock.off();
    await reaches(m, 'unreachable');
    m.wake();
    expect(rig.native.woken).toEqual([{ macs: ['aa:bb:cc:00:11:22'], host: TV_IP }]);
    await sleep(12_000);
    expect(m.getSnapshot().wake?.phase).toBe('waiting');
    await mock.on();
    await eventually(() => status(m) === 'connected', 4000);
    expect(m.getSnapshot().wake).toBeNull();
    await m.press('home');
    await eventually(() => mock.tv.keys.length === 1);
  }, 25_000);
  it('Samsung: holding a key on a slow TV leaves nothing waiting in it', async () => {
    const mock = await rig.start('samsung');
    const m = build();
    m.attach();
    await m.pair((await m.findByIp('samsung', TV_IP))!);
    await reaches(m, 'connected');
    await sleep(100);
    mock.q.slowMs = 100;
    m.holdStart('down');
    await sleep(1500);
    m.holdEnd();
    const taken = mock.tv.keys.length as number;
    expect(taken).toBeGreaterThan(3);
    await sleep(800);
    expect(mock.tv.keys.length - taken).toBeLessThanOrEqual(1);
  });
});
