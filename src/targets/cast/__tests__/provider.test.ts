import type { TargetDevice } from '../../types';
import { CastProvider } from '../provider';
import { FakeCast, type TvQuirks } from '../testing';

const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const TV = { id: 'tv1', kind: 'cast', name: 'Old name' } as const;
const go = () => new AbortController().signal;

beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => jest.useRealTimers());

function setup(quirks: Partial<TvQuirks> = {}) {
  const tv = new FakeCast(quirks);
  return { tv, provider: new CastProvider(() => tv, () => tv.net, () => tv.server) };
}
async function outcome(p: Promise<unknown>, ms: number): Promise<unknown> {
  let out: unknown = 'pending';
  p.then((v) => (out = v), (e: unknown) => (out = e));
  for (let t = 0; t < ms && out === 'pending'; t += 50) await tick(50);
  return out;
}

describe('availability', () => {
  it('a phone without Google Play services: not on this phone, and nothing throws', async () => {
    const { tv, provider } = setup();
    tv.usableNow = false;
    const { onSession } = tv;
    tv.onSession = () => {
      throw new Error('must not be touched');
    };
    await provider.start();
    expect(await provider.availability()).toBe('notOnThisPhone');
    await provider.discover(() => {}, go());
    await expect(provider.connect(TV, go())).rejects.toMatchObject({ code: 'refused' });
    // Updated in the Play Store while the app was open.
    tv.usableNow = true;
    tv.onSession = onSession;
    expect(await provider.availability()).toBe('ready');
  });

  it('an SDK that cannot be created is "not on this phone"', async () => {
    const { tv } = setup();
    const provider = new CastProvider(
      () => {
        throw new Error('no native module');
      },
      () => tv.net,
    );
    await provider.start();
    expect(await provider.availability()).toBe('notOnThisPhone');
  });

  it('no local network permission, no Wi-Fi', async () => {
    const { tv, provider } = setup();
    tv.net.localNetworkAllowed = async () => false;
    expect(await provider.availability()).toBe('needsPermission');
    tv.wifiState = { connected: false };
    expect(await provider.availability()).toBe('noWifi');
  });
});

describe('discover', () => {
  it('gives known and new devices until aborted, and stops the search', async () => {
    const { tv, provider } = setup();
    tv.listed = false;
    const found: TargetDevice[] = [];
    const stop = new AbortController();
    const done = provider.discover((d) => found.push(d), stop.signal);
    await tick(10);
    expect(tv.discovering).toBe(true);
    tv.appear();
    expect(found).toEqual([{ id: 'tv1', kind: 'cast', name: 'Living Room TV', model: 'Chromecast', ip: '192.168.1.50' }]);
    stop.abort();
    await done;
    tv.appear();
    expect(found).toHaveLength(1);
    expect(tv.discovering).toBe(false);
  });

  it('finds a TV the library does not tell about, and tells it once', async () => {
    const { tv, provider } = setup();
    tv.listed = false;
    const found: TargetDevice[] = [];
    const stop = new AbortController();
    const done = provider.discover((d) => found.push(d), stop.signal);
    await tick(10);
    tv.listed = true; // Play services were switched on after the app opened: no event
    await tick(2_000);
    expect(found).toHaveLength(1);
    await tick(10_000);
    expect(found).toHaveLength(1);
    stop.abort();
    await done;
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('connect', () => {
  it('a remembered TV is looked for first, and its name is the one it has today', async () => {
    const { tv, provider } = setup();
    tv.listed = false;
    const connecting = provider.connect(TV, go());
    await tick(2_000);
    tv.appear();
    expect(await outcome(connecting, 5_000)).toMatchObject({ device: { name: 'Living Room TV' } });
  });

  it('a TV that is off', async () => {
    const { tv, provider } = setup();
    tv.listed = false;
    expect(await outcome(provider.connect(TV, go()), 10_000)).toMatchObject({ code: 'unreachable' });
    expect(tv.log).toEqual([]);
  });

  it('Wi-Fi without internet: the TV says no, or says nothing; never hangs', async () => {
    const a = setup({ internet: false });
    expect(await outcome(a.provider.connect(TV, go()), 5_000)).toMatchObject({ code: 'refused' });
    const b = setup({ internet: 'hangs' });
    expect(await outcome(b.provider.connect(TV, go()), 14_900)).toMatchObject({ code: 'timeout' });
    expect(b.tv.log).toContain('end:true');
  });

  it('Cancel while connecting: nothing is left on the TV, and the next try works', async () => {
    const { tv, provider } = setup({ startDelayMs: 3_000 });
    const stop = new AbortController();
    const connecting = outcome(provider.connect(TV, stop.signal), 10_000);
    await tick(1_000);
    stop.abort();
    expect(await connecting).toMatchObject({ code: 'unreachable' });
    expect(tv.log).toEqual(['start', 'end:true']);
    expect(await outcome(provider.connect(TV, go()), 10_000)).toHaveProperty('device');
  });

  it('connecting again right after Disconnect waits for the SDK', async () => {
    const { tv, provider } = setup();
    const first = provider.connect(TV, go());
    await tick(1_500);
    void (await first).end();
    expect(await outcome(provider.connect(TV, go()), 5_000)).toHaveProperty('device');
    expect(tv.log).toEqual(['start', 'end:true', 'start']);
  });
});

describe('sessions nobody asked for', () => {
  it('one from before the app was killed is dropped when the app starts; the TV is left alone', async () => {
    const { tv, provider } = setup();
    tv.session = 'up';
    await provider.start();
    await tick(200);
    expect(tv).toMatchObject({ session: 'none', log: ['end:false'] });
  });

  it('one the SDK revives later is dropped too', async () => {
    const { tv, provider } = setup();
    await provider.start();
    tv.resume();
    await tick(200);
    expect(tv).toMatchObject({ session: 'none', log: ['end:false'] });
  });

  it('a TV that answers after "Cancel" is closed again', async () => {
    const { tv, provider } = setup({ internet: 'hangs' });
    const stop = new AbortController();
    const connecting = outcome(provider.connect(TV, stop.signal), 5_000);
    await tick(500);
    stop.abort();
    await connecting;
    tv.log.length = 0;
    tv.session = 'up';
    tv.emit({ type: 'started' });
    await tick(200);
    expect(tv).toMatchObject({ session: 'none', log: ['end:true'] });
  });

  it('a lost session that comes back by itself is not kept', async () => {
    const { tv, provider } = setup();
    const connecting = provider.connect(TV, go());
    await tick(1_500);
    const session = await connecting;
    tv.suspend();
    await tick(63_000);
    expect(session.getState().endReason).toBe('lost');
    tv.resume();
    await tick(200);
    expect(tv.session).toBe('none');
  });
});
