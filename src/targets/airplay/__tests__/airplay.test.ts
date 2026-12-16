import { request } from '../../dlna/testing';
import type { TargetDevice, TargetState } from '../../types';
import type { AirPlayLoad, AirPlayNative, AirPlayRoute, AirPlayStatus } from '../native';
import { AirPlayProvider } from '../provider';
import { airPlayErrorCode } from '../session';

const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const DEVICE: TargetDevice = { id: 'airplay', kind: 'airplay', name: 'Apple TV' };
beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => jest.useRealTimers());

/** modules/tvbeam-airplay as JS sees it. */
class FakeAirPlay {
  current: AirPlayRoute = { active: true, name: 'Living Room' };
  loads: AirPlayLoad[] = [];
  log: string[] = [];
  loadError: string | null = null;
  loadMs = 100;
  private readonly subs = { onRoute: new Set<(r: AirPlayRoute) => void>(), onStatus: new Set<(s: AirPlayStatus) => void>() };
  addListener(name: 'onRoute' | 'onStatus', l: never) {
    this.subs[name].add(l);
    return { remove: () => void this.subs[name].delete(l) };
  }
  get listening() {
    return this.subs.onRoute.size + this.subs.onStatus.size;
  }
  setRoute(r: AirPlayRoute) {
    this.current = r;
    [...this.subs.onRoute].forEach((l) => l(r));
  }
  status(s: Partial<AirPlayStatus>) {
    const id = this.loads[this.loads.length - 1]?.id ?? 0;
    [...this.subs.onStatus].forEach((l) => l({ id, player: 'playing', positionMs: 0, external: true, ...s }));
  }
  route = () => this.current;
  async load(r: AirPlayLoad) {
    this.loads.push(r);
    await new Promise((done) => setTimeout(done, this.loadMs));
    if (this.loadError) throw new Error(this.loadError);
  }
  private readonly note = (name: string) => async () => void this.log.push(name);
  play = this.note('play');
  pause = this.note('pause');
  stop = this.note('stop');
  release = this.note('release');
  async seek(ms: number) {
    this.log.push(`seek:${ms}`);
    await new Promise((done) => setTimeout(done, 50));
    return true;
  }
}

async function outcome(p: Promise<unknown>, ms = 10_000): Promise<unknown> {
  let out: unknown = 'pending';
  p.then((v) => (out = v ?? 'ok'), (e: unknown) => (out = e));
  for (let t = 0; t < ms && out === 'pending'; t += 50) await tick(50);
  return out;
}
async function start(opens: 'yes' | 'gone' = 'yes') {
  const ios = new FakeAirPlay();
  const stillOpens = jest.fn(async () => opens);
  const provider = new AirPlayProvider(ios as unknown as AirPlayNative, { stillOpens });
  const session = await provider.connect(DEVICE, new AbortController().signal);
  const states: TargetState[] = [];
  session.subscribe((s) => states.push(s));
  return { ios, provider, session, states, stillOpens };
}

describe('choosing a receiver', () => {
  it('Android: not on this phone', async () => {
    const provider = new AirPlayProvider(null, { stillOpens: async () => 'yes' });
    expect(await provider.availability()).toBe('notOnThisPhone');
    await provider.discover(() => {}, new AbortController().signal);
    await expect(provider.connect(DEVICE, new AbortController().signal)).rejects.toMatchObject({ code: 'refused' });
  });

  it('reports the receiver once the user has picked one in the iOS sheet', async () => {
    const { provider, ios, session } = await start();
    await session.end();
    ios.current = { active: false };
    const found: TargetDevice[] = [];
    const stop = new AbortController();
    const done = provider.discover((d) => found.push(d), stop.signal);
    expect(found).toEqual([]);
    ios.setRoute({ active: true, name: 'Bedroom' });
    expect(found).toEqual([{ id: 'airplay', kind: 'airplay', name: 'Bedroom' }]);
    stop.abort();
    await done;
    expect(ios.listening).toBe(0);
  });

  it('connect waits a moment for the route, then says it is not there', async () => {
    const { provider, ios, session } = await start();
    await session.end();
    ios.current = { active: false };
    const late = provider.connect(DEVICE, new AbortController().signal);
    await tick(1_000);
    ios.setRoute({ active: true, name: 'Bedroom' });
    expect(await outcome(late)).toMatchObject({ device: { name: 'Bedroom' } });
    ios.current = { active: false };
    expect(await outcome(provider.connect(DEVICE, new AbortController().signal))).toMatchObject({ code: 'unreachable' });
  });
});

describe('playing', () => {
  it('plays the phone file itself, gives the position, and reports the end', async () => {
    const { session, ios, states } = await start();
    expect(session.capabilities).toMatchObject({ photo: false, video: true, audio: true, volume: false, subtitles: 'none' });
    const loading = session.load(request('video', { url: '', startMs: 5_000 }, { uri: 'ph://A/L0/001', source: 'library' }));
    expect(session.getState()).toMatchObject({ player: 'loading', positionMs: 5_000 });
    expect(await outcome(loading)).toBe('ok');
    expect(ios.loads).toEqual([{ id: 1, uri: 'ph://A/L0/001', startMs: 5_000, video: true }]);
    ios.status({ player: 'buffering', positionMs: 5_000 });
    expect(session.getState().player).toBe('loading');
    ios.status({ player: 'playing', positionMs: 6_000, durationMs: 20_000 });
    ios.status({ player: 'buffering', positionMs: 6_000 });
    expect(session.getState()).toMatchObject({ player: 'buffering', positionMs: 6_000, durationMs: 20_000 });
    ios.status({ player: 'finished', positionMs: 19_990 });
    expect(session.getState()).toMatchObject({ player: 'finished', positionMs: 20_000 });
    expect(states.every((s) => s.connection === 'connected')).toBe(true);
  });

  it('refuses photos without touching the player', async () => {
    const { session, ios } = await start();
    await expect(session.load(request('photo'))).rejects.toMatchObject({ code: 'unsupported' });
    expect(ios.loads).toEqual([]);
  });

  it('a newer load makes the older one resolve, and late news about the old file is ignored', async () => {
    const { session, ios } = await start();
    const a = outcome(session.load(request()));
    const b = outcome(session.load(request('audio')));
    expect(await a).toBe('ok');
    expect(await b).toBe('ok');
    ios.status({ id: 1, player: 'finished', positionMs: 9 });
    expect(session.getState().player).toBe('loading');
    ios.status({ id: 2, player: 'playing' });
    expect(session.getState().player).toBe('playing');
  });

  it('a seek shows where it goes, not where the player still is', async () => {
    const { session, ios } = await start();
    await outcome(session.load(request()));
    ios.status({ positionMs: 1_000, durationMs: 60_000 });
    const seeking = session.seek(90_000);
    ios.status({ positionMs: 2_000, durationMs: 60_000 });
    expect(session.getState().positionMs).toBe(59_000);
    await outcome(seeking);
    expect(ios.log).toEqual(['seek:59000']);
  });

  it.each([
    ['AVFoundationErrorDomain:-11828', 'unsupported'],
    ['AVFoundationErrorDomain:-11833', 'unsupported'],
    ['NSURLErrorDomain:-1001', 'timeout'],
    ['NSURLErrorDomain:-1100', 'fetchFailed'],
    ['Error Domain ERR_GONE', 'fetchFailed'],
    ['AVFoundationErrorDomain:-11800', 'unknown'],
  ])('%s is %s, in the rejection and in the state', async (text, code) => {
    const { session, ios } = await start();
    ios.loadError = text;
    expect(await outcome(session.load(request()))).toMatchObject({ name: 'TargetError', code });
    expect(session.getState()).toMatchObject({ player: 'failed', error: code });
    expect(airPlayErrorCode(text)).toBe(code);
  });

  it('a file picked earlier is opened again first; gone = fetchFailed', async () => {
    const { session, ios, stillOpens } = await start('gone');
    expect(await outcome(session.load(request()))).toMatchObject({ code: 'fetchFailed' });
    expect(stillOpens).toHaveBeenCalledTimes(1);
    expect(ios.loads).toEqual([]);
    expect(await outcome(session.load(request('video', {}, { source: 'library' })))).toBe('ok');
  });

  it('nothing happens for 30 seconds: timeout, and it cannot start later', async () => {
    const { session, ios } = await start();
    await outcome(session.load(request()));
    await tick(31_000);
    expect(session.getState()).toMatchObject({ player: 'failed', error: 'timeout' });
    expect(ios.log).toContain('stop');
  });
});

describe('the receiver leaves', () => {
  it('comes back within 30 seconds: goes on playing', async () => {
    const { session, ios } = await start();
    await outcome(session.load(request()));
    ios.status({ positionMs: 4_000 });
    ios.setRoute({ active: false, reason: 'gone' });
    ios.status({ player: 'paused', positionMs: 4_000 }); // the native side paused it
    expect(session.getState()).toMatchObject({ connection: 'reconnecting', player: 'playing' });
    await expect(session.pause()).rejects.toMatchObject({ code: 'unreachable' });
    await tick(10_000);
    ios.setRoute({ active: true, name: 'Living Room' });
    expect(session.getState().connection).toBe('connected');
    expect(ios.log).toEqual(['play']);
  });

  it('was paused: stays paused', async () => {
    const { session, ios } = await start();
    await outcome(session.load(request()));
    ios.status({ player: 'paused', positionMs: 4_000 });
    ios.setRoute({ active: false, reason: 'gone' });
    ios.current = { active: true }; // the event got lost: seen by the next look
    await tick(1_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'paused' });
    expect(ios.log).toEqual([]);
  });

  it('for good: lost after 30 seconds awake', async () => {
    const { session, ios } = await start();
    ios.setRoute({ active: false, reason: 'gone' });
    await tick(10_000);
    jest.setSystemTime(Date.now() + 600_000);
    await tick(15_000);
    expect(session.getState().connection).toBe('reconnecting');
    await tick(8_000);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'lost' });
    expect(ios.log).toEqual(['release']);
    expect(ios.listening).toBe(0);
  });

  it('"iPhone" chosen in Control Center: stopped by the user, not an error', async () => {
    const { session, ios } = await start();
    ios.setRoute({ active: false, reason: 'chosen' });
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'takenOver' });
  });

  it('end() is idempotent and frees everything', async () => {
    const { session, ios } = await start();
    const loading = outcome(session.load(request('audio')));
    await session.end();
    await session.end();
    expect(await loading).toMatchObject({ code: 'unreachable' });
    expect(ios.log).toEqual(['release']);
    expect(ios.listening).toBe(0);
    await expect(session.play()).rejects.toMatchObject({ code: 'unreachable' });
  });
});
