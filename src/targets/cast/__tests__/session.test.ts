import { request } from '../../dlna/testing';
import type { TargetState } from '../../types';
import { CastProvider } from '../provider';
import type { CastSession } from '../session';
import { FakeCast, type TvQuirks } from '../testing';

const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const TV = { id: 'tv1', kind: 'cast', name: 'Living Room TV' } as const;

beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => jest.useRealTimers());

async function settle(p: Promise<unknown>, ms = 40_000): Promise<unknown> {
  let out: unknown = 'pending';
  p.then(() => (out = 'ok'), (e: unknown) => (out = e));
  for (let t = 0; t < ms && out === 'pending'; t += 50) await tick(50);
  return out;
}
async function start(quirks: Partial<TvQuirks> = {}) {
  const tv = new FakeCast(quirks);
  const provider = new CastProvider(() => tv, () => tv.net, () => tv.server);
  const connecting = provider.connect(TV, new AbortController().signal);
  await settle(connecting);
  const session: CastSession = await connecting;
  const states: TargetState[] = [];
  session.subscribe((s) => states.push(s));
  return { tv, provider, session, states };
}
const players = (s: TargetState[]) => s.map((x) => x.player).filter((p, i, a) => p !== a[i - 1]);
const caption = { url: 'http://192.168.1.20:8735/t/s.vtt', mime: 'text/vtt', language: 'en', style: { size: 'large', background: 'black' } } as const;

describe('playing', () => {
  it('plays a film to its end and gives the position the TV reports', async () => {
    const { session, states } = await start({ durationMs: 8_000 });
    expect(session.capabilities).toEqual({ photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'styled', rotateVideo: false });
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'idle', volume: 0.4, muted: false });
    expect(await settle(session.load(request()))).toBe('ok');
    await tick(3_000);
    expect(session.getState()).toMatchObject({ player: 'playing', durationMs: 8_000 });
    expect(session.getState().positionMs).toBeGreaterThan(1_500);
    expect(Date.now() - session.getState().at).toBeLessThan(1_100);
    await tick(7_000);
    expect(players(states)).toEqual(['loading', 'playing', 'finished']);
    expect(session.getState()).toMatchObject({ connection: 'connected', positionMs: 8_000 });
  });

  it('tells its listeners something at least once a second while playing', async () => {
    const { session, states } = await start();
    await settle(session.load(request()));
    await tick(1_000);
    states.length = 0;
    await tick(10_000);
    expect(states.length).toBeGreaterThanOrEqual(9);
  });

  it('starts where it was left, turns the subtitles on and restyles them while playing', async () => {
    const { session, tv } = await start();
    await settle(session.load(request('video', { startMs: 12_000, caption })));
    expect(session.getState().positionMs).toBeGreaterThanOrEqual(12_000);
    await tick(500);
    expect(tv.tracks).toEqual([1]);
    expect(tv.media?.caption).toMatchObject({ url: caption.url, mime: 'text/vtt', language: 'en' });
    expect(tv.style).toMatchObject({ backgroundColor: '#000000FF', fontScale: 1.5, edgeType: 'none' });
    expect(await settle(session.setSubtitleStyle({ size: 'small', background: 'none' }))).toBe('ok');
    expect(tv.style).toMatchObject({ fontScale: 0.75, edgeType: 'outline' });
    expect(tv.style?.backgroundColor).not.toBe('#00000000'); // the SDK takes that for "not set"
  });

  it('a style chosen while the film is loading is the one that is used', async () => {
    const { session, tv } = await start({ loadDelayMs: 2_000 });
    const loading = session.load(request('video', { caption }));
    await tick(100);
    await session.setSubtitleStyle({ size: 'small', background: 'dim' });
    await settle(loading);
    await tick(500);
    expect(tv.style).toMatchObject({ fontScale: 0.75, backgroundColor: '#00000099' });
  });

  it('pauses, plays, seeks; the old position right after a seek is not shown', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await settle(session.pause());
    expect(session.getState().player).toBe('paused');
    await settle(session.play());
    expect(session.getState().player).toBe('playing');
    const seeking = session.seek(40_000);
    expect(session.getState().positionMs).toBe(40_000);
    tv.tell(); // still at the start
    expect(session.getState().positionMs).toBe(40_000);
    await settle(seeking);
    await tick(2_000);
    expect(session.getState().positionMs).toBeGreaterThan(41_000);
  });

  it('a photo stays "playing" at 0, cannot be paused or sought, and sends no length', async () => {
    const { session, tv } = await start();
    await settle(session.load(request('photo')));
    tv.turn('paused'); // where the receiver rests
    await session.pause();
    await tick(5_000);
    expect(session.getState()).toMatchObject({ player: 'playing', positionMs: 0 });
    expect(session.getState().durationMs).toBeUndefined();
    expect(session.capabilities.seek).toBe(false);
    await expect(session.seek(5)).rejects.toMatchObject({ code: 'refused' });
    expect(tv.media?.metadata.type).toBe('photo');
    expect(tv.media?.durationMs).toBeUndefined();
    await settle(session.load(request('audio')));
    expect(session.capabilities.seek).toBe(true);
  });

  it('stop() clears the TV and keeps the session', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    expect(await settle(session.stop())).toBe('ok');
    await tick(5_000);
    expect(tv.media).toBeNull();
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'idle', positionMs: 0 });
    expect(await settle(session.stop())).toBe('ok');
    expect(await settle(session.load(request('audio')))).toBe('ok');
    expect(session.getState().player).toBe('playing');
  });
});

describe('loads on top of each other', () => {
  it('the replaced one resolves, and the state is never about the old item', async () => {
    const { session, states, tv } = await start({ loadDelayMs: 1_000 });
    const a = session.load(request('video', { url: 'http://p/a.mp4' }));
    await tick(400);
    const b = session.load(request('video', { url: 'http://p/b.mp4' }));
    const c = session.load(request('video', { url: 'http://p/c.mp4', startMs: 5_000 }));
    expect(await settle(a)).toBe('ok');
    expect(await settle(b)).toBe('ok');
    expect(await settle(c)).toBe('ok');
    expect(tv.media?.url).toBe('http://p/c.mp4');
    expect(players(states)).toEqual(['loading', 'playing']);
    expect(session.getState().positionMs).toBeGreaterThanOrEqual(5_000);
  });

  it('after load() the state is about the new item even when the old one had finished', async () => {
    const { session } = await start({ durationMs: 3_000 });
    await settle(session.load(request()));
    await tick(5_000);
    expect(session.getState().player).toBe('finished');
    const next = session.load(request());
    expect(session.getState().player).toBe('loading');
    await settle(next);
    expect(session.getState().player).toBe('playing');
  });

  it('the same link sent twice is still two items', async () => {
    const { session, states } = await start();
    await settle(session.load(request()));
    states.length = 0;
    await settle(session.load(request()));
    expect(players(states)).toEqual(['loading', 'playing']);
  });
});

describe('files the TV cannot play', () => {
  it.each([
    ['a codec it lacks', { code: 104, read: true }, 'unsupported'],
    ['a decoder that gives up', { code: 102, read: true }, 'unsupported'],
    ['a file it could not read at all (same 104)', { code: 104, read: false }, 'fetchFailed'],
    ['a broken download', { code: 103, read: true }, 'fetchFailed'],
    ['a screen is needed', { reason: 'VIDEO_DEVICE_REQUIRED', read: true }, 'unsupported'],
    ['no reason given', { code: 999, read: true }, 'unknown'],
  ])('%s', async (_, failLoad, code) => {
    for (const reasonDelayMs of [0, 150]) {
      const { session } = await start({ failLoad, reasonDelayMs });
      expect(await settle(session.load(request()))).toMatchObject({ name: 'TargetError', code });
      expect(session.getState()).toMatchObject({ connection: 'connected', player: 'failed', error: code });
      await settle(session.end());
    }
  });

  it('an error in the middle of the film', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(3_000);
    tv.turn('idle', 'error');
    await tick(500);
    expect(session.getState()).toMatchObject({ player: 'failed', error: 'unknown' });
  });

  it('a TV that never starts: timeout, and the late start is prevented', async () => {
    const { session, tv } = await start({ loadDelayMs: 100_000 });
    expect(await settle(session.load(request()))).toMatchObject({ code: 'timeout' });
    expect(tv.log).toContain('stop');
  });
});

describe('who has the TV', () => {
  it('another app on the TV: taken over, nothing is stopped there', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    tv.log.length = 0;
    tv.otherApp();
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'takenOver' });
    await settle(session.end());
    expect(tv.log).not.toContain('end:true');
  });

  it('another phone in the same player: taken over, its film goes on', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    tv.otherPhone();
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'takenOver' });
    await tick(500);
    expect(tv.media?.url).toBe('http://other/x.mp4');
    expect(tv.log).toContain('end:false');
  });

  it('another phone that cuts in while our file is loading', async () => {
    const { session, tv } = await start({ loadDelayMs: 2_000 });
    const loading = settle(session.load(request()));
    await tick(500);
    tv.otherPhone();
    expect(await loading).toMatchObject({ code: 'unreachable' });
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'takenOver' });
    await settle(session.end());
    expect(tv.media?.url).toBe('http://other/x.mp4');
  });

  it('what was on before our first file is not a takeover', async () => {
    const { session, tv } = await start({ loadDelayMs: 1_000 });
    tv.otherPhone();
    expect(session.getState().connection).toBe('connected');
    const loading = session.load(request());
    await tick(5);
    tv.tell();
    expect(await settle(loading)).toBe('ok');
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
  });

  it('Stop pressed on the TV: idle, the session stays', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(2_000);
    tv.turn('idle', 'cancelled');
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'idle' });
  });
});

describe('connection', () => {
  it('suspended and back: goes on at the right place', async () => {
    const { session, tv, states } = await start();
    await settle(session.load(request()));
    await tick(2_000);
    tv.suspend();
    expect(session.getState()).toMatchObject({ connection: 'reconnecting', player: 'playing' });
    await expect(session.pause()).rejects.toMatchObject({ code: 'unreachable' });
    await tick(12_000);
    tv.resume();
    await tick(500);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    expect(session.getState().positionMs).toBeGreaterThan(13_000);
    expect(states.some((s) => s.connection === 'ended')).toBe(false);
  });

  it('60 seconds without the TV: lost, once, and the SDK session is let go', async () => {
    const { session, tv, states } = await start();
    await settle(session.load(request()));
    tv.suspend();
    await tick(58_000);
    expect(session.getState().connection).toBe('reconnecting');
    await tick(4_000);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'lost' });
    expect(states.filter((s) => s.connection === 'ended')).toHaveLength(1);
    expect(tv.session).toBe('none');
    expect(tv.listening).toBe(0);
  });

  it('time asleep does not count', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    tv.suspend();
    await tick(5_000);
    jest.setSystemTime(Date.now() + 600_000);
    await tick(3_000);
    expect(session.getState().connection).toBe('reconnecting');
    tv.resume();
    await tick(500);
    expect(session.getState().connection).toBe('connected');
  });

  it('the TV stops answering without a word from the SDK', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    tv.online = false;
    await tick(8_000);
    expect(session.getState().connection).toBe('reconnecting');
    tv.online = true;
    await tick(8_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
  });

  it('the SDK gives up early: joins the same player again', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    tv.suspend();
    await tick(3_000);
    tv.dropSession('NETWORK_ERROR');
    tv.listed = false;
    await tick(6_000);
    expect(session.getState().connection).toBe('reconnecting');
    tv.appear();
    await tick(4_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    expect(session.getState().positionMs).toBeGreaterThan(9_000);
  });

  it('Wi-Fi off: reconnecting; another network: networkChanged', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    tv.setWifi({ connected: false });
    expect(session.getState().connection).toBe('reconnecting');
    tv.setWifi({ connected: true, networkId: 'home' });
    await tick(1_500);
    expect(session.getState().connection).toBe('connected');
    tv.setWifi({ connected: true, networkId: 'cafe' });
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'networkChanged' });
  });

  it('Wi-Fi back without saying which network yet: the session stays until it is known to be another one', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    tv.setWifi({ connected: false });
    tv.setWifi({ connected: true });
    await tick(1_500);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    tv.setWifi({ connected: true, networkId: 'home' });
    expect(session.getState().connection).toBe('connected');
    tv.setWifi({ connected: true, networkId: 'cafe' });
    expect(session.getState().endReason).toBe('networkChanged');
  });

  it('end(): stops the TV, is idempotent, quick, and leaves no listener', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    const t = Date.now();
    expect(await settle(Promise.all([session.end(), session.end()]))).toBe('ok');
    expect(Date.now() - t).toBeLessThan(1_500);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'user' });
    expect(tv.media).toBeNull();
    expect(tv.listening).toBe(0);
    await expect(session.load(request())).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('end() in the middle of a load: the load rejects, nothing starts later', async () => {
    const { session, tv } = await start({ loadDelayMs: 2_000 });
    const loading = settle(session.load(request()));
    await tick(300);
    await settle(session.end());
    await tick(5_000);
    expect(await loading).toMatchObject({ code: 'unreachable' });
    expect(session.getState().connection).toBe('ended');
    expect(tv.session).toBe('none');
  });
});

describe('sound', () => {
  it('sets volume and mute, and follows the TV remote', async () => {
    const { session, tv } = await start();
    await settle(session.setVolume(0.7));
    await settle(session.setMuted(true));
    await tick(3_000);
    expect(tv).toMatchObject({ level: 0.7, muted: true });
    expect(session.getState()).toMatchObject({ volume: 0.7, muted: true });
    tv.level = 0.2;
    await tick(2_500);
    expect(session.getState().volume).toBe(0.2);
  });

  it('a TV that ignores volume twice controls its own', async () => {
    const { session } = await start({ volumeFixed: true });
    for (const v of [0.6, 0.8]) {
      await settle(session.setVolume(v));
      await tick(4_000);
      expect(session.getState().volume).toBe(0.4);
    }
    expect(session.capabilities.volume).toBe(false);
    await expect(session.setVolume(0.5)).rejects.toMatchObject({ code: 'refused' });
  });

  it('a speaker takes music only', async () => {
    const { session } = await start({ screen: false });
    expect(session.capabilities).toMatchObject({ photo: false, video: false, audio: true, subtitles: 'none' });
    await expect(session.load(request('photo'))).rejects.toMatchObject({ code: 'unsupported' });
    expect(await settle(session.load(request('audio')))).toBe('ok');
  });
});
