import { LanHttpError } from '@/net/http';
import type { WifiState } from '@/net/types';

import type { TargetDevice, TargetState } from '../../types';
import { DlnaProvider } from '../provider';
import type { DlnaSession } from '../session';
import { createLab, request } from '../testing';

const HOST = '192.168.1.50:2047';
const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => jest.useRealTimers());

async function start(quirks: object = {}, wifi?: WifiState) {
  const lab = createLab();
  if (wifi) lab.setWifi(wifi);
  const tv = lab.addTv(quirks);
  const provider = new DlnaProvider(() => lab.net, () => lab.http);
  const device: TargetDevice = { id: String(tv.quirks.udn), kind: 'dlna', name: 'TV', ip: '192.168.1.50', descriptionUrl: `http://${HOST}/` };
  const connecting = provider.connect(device, new AbortController().signal);
  await tick(200);
  const session: DlnaSession = await connecting;
  await tick(100); // the first reading of the volume
  const states: TargetState[] = [];
  session.subscribe((s) => states.push(s));
  return { lab, tv, provider, session, states, device };
}
/** Runs the clock while waiting; gives back the error instead of throwing it. */
async function settle(p: Promise<unknown>, ms = 10_000): Promise<unknown> {
  let out: unknown = 'pending';
  p.then(() => (out = 'ok'), (e: unknown) => (out = e));
  for (let t = 0; t < ms && out === 'pending'; t += 50) await tick(50);
  return out;
}
const players = (s: TargetState[]) => s.map((x) => x.player).filter((p, i, a) => p !== a[i - 1]);

describe('playing', () => {
  it('finishes when the film ends between the question about the state and the one about the position', async () => {
    const { session, lab, tv, states } = await start({ durationMs: 8000 });
    expect(await settle(session.load(request()))).toBe('ok');
    let hit = false;
    lab.hooks.before = async (body) => {
      // The TV said "playing"; the film is over before the next question arrives.
      if (hit || !body.includes('GetPositionInfo') || tv.position() < 6_500) return;
      hit = true;
      await new Promise((ok) => setTimeout(ok, 2_000));
    };
    await tick(20_000);
    expect(hit).toBe(true);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'finished', positionMs: 8000 });
    expect(states.every((x) => x.connection === 'connected')).toBe(true);
  });
  it('loads, plays to the end, and reports the TV position every second', async () => {
    const { session, states, lab, tv } = await start({ durationMs: 8000 });
    expect(session.capabilities).toEqual({ photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'plain', rotateVideo: false });
    expect(await settle(session.load(request()))).toBe('ok');
    expect(session.getState().player).toBe('loading');
    await tick(4000);
    expect(session.getState()).toMatchObject({ player: 'playing', durationMs: 8000 });
    expect([2000, 3000]).toContain(session.getState().positionMs);
    await tick(7000);
    expect(players(states)).toEqual(['loading', 'playing', 'finished']);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'finished', positionMs: 8000 });
    expect(lab.seen.maxInFlight).toBeLessThanOrEqual(3); // only while connecting
    expect(tv.log.filter((l) => l.startsWith('Stop'))).toEqual([]);
  });
  it('never has two requests open', async () => {
    const { session, lab } = await start();
    await settle(session.load(request()));
    lab.seen.maxInFlight = 0;
    const all = Promise.all([session.seek(20_000), session.setVolume(0.5), session.pause(), session.play(), session.setMuted(true)]);
    await tick(5000);
    await all;
    expect(lab.seen.maxInFlight).toBe(1);
  });
  it('pauses and resumes', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(3000);
    expect(await settle(session.pause())).toBe('ok');
    const at = session.getState().positionMs;
    await tick(5000);
    expect(session.getState()).toMatchObject({ player: 'paused' });
    expect(session.getState().positionMs - at).toBeLessThanOrEqual(1000);
    await settle(session.play());
    await tick(2000);
    expect(session.getState().player).toBe('playing');
    expect(tv.log.slice(-2)).toEqual(['Pause', 'Play']);
  });
  it('repeats a pause or play the TV answered and lost, without flickering', async () => {
    const { session, tv, states } = await start({ loses: 0 });
    await settle(session.load(request()));
    await tick(3000);
    for (const [what, want] of [['pause', 'PAUSED_PLAYBACK'], ['play', 'PLAYING']] as const) {
      tv.quirks.loses = 1;
      states.length = 0;
      await settle(session[what]());
      await tick(4000);
      expect(tv.state.state).toBe(want);
      expect(players(states)).toEqual([what === 'pause' ? 'paused' : 'playing']);
    }
  });
  it('starts in the middle: shows "loading" until the TV has jumped', async () => {
    const { session, states } = await start();
    await settle(session.load(request('video', { startMs: 60_000 })));
    await tick(4000);
    expect(session.getState().player).toBe('playing');
    expect(session.getState().positionMs).toBeGreaterThanOrEqual(60_000);
    expect(states.filter((s) => s.positionMs < 60_000)).toEqual([]);
  });
  it.each([{ openMs: 2500 }, { openMs: 2500, earlyDuration: 1 }])('starts in the middle although the TV forgets early seeks: %o', async (quirk) => {
    const { session, tv } = await start(quirk);
    await settle(session.load(request('video', { startMs: 60_000 })));
    await tick(10_000);
    expect(tv.position()).toBeGreaterThanOrEqual(60_000);
    expect(session.capabilities.seek).toBe(true);
    expect(Math.abs(session.getState().positionMs - tv.position())).toBeLessThan(2000);
  });
  it('keeps the first of two fast loads off the TV', async () => {
    const { session, tv } = await start();
    const a = session.load(request());
    const b = session.load(request('audio'));
    expect([await settle(a), await settle(b)]).toEqual(['ok', 'ok']);
    await tick(2000);
    expect(tv.state.uri).toMatch(/a\.mp3$/);
    expect(session.getState().player).toBe('playing');
  });
  it('stop keeps the session', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(2000);
    await settle(session.stop());
    await tick(12_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'idle', positionMs: 0 });
    expect(tv.state.state).toBe('STOPPED');
    await expect(session.play()).rejects.toMatchObject({ code: 'refused' });
  });
});

describe('seeking', () => {
  it('shows the target at once and then the TV position', async () => {
    const { session, states } = await start();
    await settle(session.load(request()));
    await tick(2000);
    states.length = 0;
    expect(await settle(session.seek(90_000))).toBe('ok');
    await tick(3000);
    expect(states.every((s) => s.positionMs >= 90_000)).toBe(true);
  });
  it('falls back to ABS_TIME and remembers it', async () => {
    const { session, tv } = await start({ seekModes: ['ABS_TIME'] });
    await settle(session.load(request()));
    await tick(2000);
    expect(await settle(session.seek(30_000))).toBe('ok');
    expect(tv.log.filter((l) => l.startsWith('Seek'))).toEqual(['Seek ABS_TIME 00:00:30']);
  });
  it('waits while the TV is still opening the file', async () => {
    const { session, tv } = await start({ loadMs: 2500 });
    await settle(session.load(request()));
    expect(await settle(session.seek(30_000))).toBe('ok');
    expect(tv.position()).toBeGreaterThanOrEqual(30_000);
    expect(session.capabilities.seek).toBe(true);
  });
  it('puts a seek off while paused when the TV refuses it there', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(2000);
    await settle(session.pause());
    expect(await settle(session.seek(45_000))).toBe('ok');
    await tick(4000);
    expect(session.getState()).toMatchObject({ player: 'paused', positionMs: 45_000 });
    await settle(session.play());
    await tick(2500);
    expect(tv.position()).toBeGreaterThanOrEqual(45_000);
    expect(session.getState().player).toBe('playing');
  });
  it('seeks right after a play that got lost', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(2000);
    await settle(session.pause());
    await tick(1500);
    tv.quirks.loses = 1;
    await settle(session.play());
    expect(await settle(session.seek(70_000))).toBe('ok');
    await tick(1000);
    expect(tv.state.state).toBe('PLAYING');
    expect(tv.position()).toBeGreaterThanOrEqual(70_000);
  });
  it('says so when the TV has no seek', async () => {
    const { session } = await start({ seek: false });
    expect(session.capabilities.seek).toBe(false);
    await settle(session.load(request('video', { startMs: 50_000 })));
    await tick(2500);
    expect(session.getState()).toMatchObject({ player: 'playing' });
    await expect(session.seek(1000)).rejects.toMatchObject({ code: 'refused' });
  });
  it('gives up on a TV that lists Seek but never does it', async () => {
    const { session } = await start({ seekModes: [] });
    await settle(session.load(request()));
    await tick(2000);
    expect(await settle(session.seek(5000))).toMatchObject({ code: 'refused' });
    expect(session.capabilities.seek).toBe(false);
  });
});

describe('volume', () => {
  it('maps 0…1 to the scale of the TV', async () => {
    const { session, tv } = await start({ volumeMax: 50 });
    await tick(100);
    expect(session.getState().volume).toBeCloseTo(0.3);
    await settle(session.setVolume(0.5));
    expect(tv.state.volume).toBe(25);
    await settle(session.setMuted(true));
    expect([tv.state.mute, session.getState().muted]).toEqual([1, true]);
  });
  it('sends only the last of many slider values', async () => {
    const { session, tv } = await start();
    const drag = [0.1, 0.2, 0.3, 0.4, 0.9].map((v) => session.setVolume(v));
    await tick(500);
    await Promise.all(drag);
    expect(tv.log.filter((l) => l.startsWith('SetVolume')).length).toBeLessThanOrEqual(2);
    expect(tv.state.volume).toBe(90);
  });
  it('mutes by volume where the TV ignores mute', async () => {
    const { session, tv } = await start({ muteIgnored: true });
    expect(await settle(session.setMuted(true))).toBe('ok');
    await tick(12_000);
    expect([tv.state.volume, session.getState().muted]).toEqual([0, true]);
    await settle(session.setMuted(false));
    expect([tv.state.volume, session.getState().muted]).toEqual([30, false]);
    await settle(session.setMuted(true));
    await settle(session.setVolume(0.6));
    expect([tv.state.volume, session.getState().muted]).toEqual([60, false]);
  });
  it('notices a TV without volume, or one that ignores it', async () => {
    expect((await start({ volumeMax: 0 })).session.capabilities.volume).toBe(false);
    const { session } = await start({ volumeFixed: true });
    await settle(session.load(request()));
    for (const v of [0.8, 0.5]) {
      await settle(session.setVolume(v));
      await tick(2000);
    }
    expect(session.capabilities.volume).toBe(false);
    expect(session.getState().volume).toBeCloseTo(0.3);
  });
});

describe('what TVs refuse', () => {
  it('stops first when the TV insists', async () => {
    const { session, tv } = await start({ stopFirst: true });
    await settle(session.load(request()));
    await tick(2000);
    expect(await settle(session.load(request('audio')))).toBe('ok');
    expect(tv.state.uri).toMatch(/a\.mp3$/);
  });
  it('drops subtitles the TV chokes on, and says so', async () => {
    const { session, tv } = await start({ strictMetadata: true });
    const caption = { url: 'http://192.168.1.20:8735/token/s.srt', mime: 'text/srt', style: { size: 'medium', background: 'dim' } as const };
    expect(await settle(session.load(request('video', { caption })))).toBe('ok');
    expect(tv.state.meta).toContain('v.mp4');
    expect(session.capabilities.subtitles).toBe('none');
  });
  it.each([[714, 'unsupported'], [716, 'fetchFailed'], [606, 'refused'], [999, 'unknown']])('fault %i -> %s', async (refuse, code) => {
    const { session } = await start({ refuse });
    expect(await settle(session.load(request()))).toMatchObject({ name: 'TargetError', code });
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'failed', error: code });
  });
  it.each([{ cannotPlay: true }, { reportsError: true }])('reports a file it takes and then drops: %o', async (quirk) => {
    const { session } = await start(quirk);
    expect(await settle(session.load(request()))).toBe('ok');
    await tick(6000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'failed', error: 'unknown' });
  });
  it('gives up on a file that never starts', async () => {
    const { session } = await start({ loadMs: 1e9 });
    await settle(session.load(request()));
    await tick(32_000);
    expect(session.getState()).toMatchObject({ player: 'failed', error: 'timeout' });
  });
  it('tells the truth about a black TV: PLAYING, position 0', async () => {
    const { session } = await start({ black: true });
    await settle(session.load(request()));
    await tick(15_000);
    expect(session.getState()).toMatchObject({ player: 'playing', positionMs: 0 });
  });
});

describe('who stopped it', () => {
  it('the remote of the TV', async () => {
    const { session, tv, lab } = await start();
    await settle(session.load(request()));
    await tick(5000);
    tv.remoteStop();
    await tick(3000);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'takenOver', player: 'idle' });
    expect(tv.log).not.toContain('Stop');
    expect(lab.wifiListeners.size).toBe(0);
    const n = lab.seen.requests;
    await tick(20_000);
    expect(lab.seen.requests).toBe(n);
  });
  it('another app', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(5000);
    tv.otherApp();
    await tick(2000);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'takenOver' });
    expect(tv.log).not.toContain('Stop');
  });
  it('not another app: the TV still names the file from before', async () => {
    const { session, tv } = await start({ staleUri: true });
    tv.otherApp('http://192.168.1.77:9000/old.mp4');
    await settle(session.load(request('photo')));
    await tick(20_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
  });
  it('photos: staying on screen although the TV says STOPPED, or stopped with the remote', async () => {
    const a = await start({ photoStops: true });
    await settle(a.session.load(request('photo')));
    await tick(30_000);
    expect(a.session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    const b = await start();
    await settle(b.session.load(request('photo')));
    await tick(8000);
    b.tv.remoteStop();
    await tick(3000);
    expect(b.session.getState().endReason).toBe('takenOver');
  });
  it('photos drawn outside the player: shown, not failed; the song before them is stopped first', async () => {
    const { session, tv } = await start({ photoOutside: true });
    await settle(session.load(request('audio')));
    await tick(2000);
    await settle(session.load(request('photo')));
    await tick(20_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing', positionMs: 0 });
    expect(tv.log.slice(-3)).toEqual(['Stop', expect.stringContaining('p.jpg'), 'Play']);
  });
  it('the user', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(2000);
    const t = Date.now();
    expect(await settle(session.end())).toBe('ok');
    expect(Date.now() - t).toBeLessThan(2000);
    await session.end();
    expect(tv.state.state).toBe('STOPPED');
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'user' });
    await expect(session.load(request())).rejects.toMatchObject({ code: 'unreachable' });
  });
});

describe('losing the TV', () => {
  it('one question without an answer in time is not shown; two in a row are, and a refusal is at once', async () => {
    const { session, lab, states } = await start();
    await settle(session.load(request()));
    await tick(5_000);
    states.length = 0;
    let late = 1;
    lab.hooks.before = async (body) => {
      if (!body.includes('GetTransportInfo') || late <= 0) return;
      late--;
      await new Promise((ok) => setTimeout(ok, 3_000));
      throw new LanHttpError('timeout');
    };
    await tick(10_000);
    expect(late).toBe(0);
    expect(states.every((s) => s.connection === 'connected')).toBe(true);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    late = 2;
    await tick(12_000);
    expect(states.map((s) => s.connection).filter((c, i, a) => c !== a[i - 1])).toEqual(['connected', 'reconnecting', 'connected']);
    lab.hooks.before = undefined;
    lab.down.set(HOST, 'refused');
    await tick(1_500);
    expect(session.getState().connection).toBe('reconnecting');
  });
  it.each(['refused', 'timeout'] as const)('%s: reconnecting, then lost after 60 seconds', async (how) => {
    const { session, lab, states } = await start();
    await settle(session.load(request()));
    await tick(3000);
    const off = Date.now();
    lab.down.set(HOST, how);
    await tick(how === 'timeout' ? 8_000 : 4_500);
    expect(session.getState().connection).toBe('reconnecting');
    await tick(how === 'timeout' ? 50_000 : 54_000);
    expect(session.getState().connection).toBe('reconnecting');
    await tick(4_000);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'lost' });
    expect(states[states.length - 1].at - off).toBeLessThan(63_000);
    const t = Date.now();
    expect(await settle(session.end())).toBe('ok');
    expect(Date.now() - t).toBeLessThan(2000);
  });
  it('goes on when the TV answers again', async () => {
    const { session, lab } = await start();
    await settle(session.load(request()));
    await tick(3000);
    lab.down.set(HOST, 'timeout');
    await tick(15_000);
    lab.down.clear();
    await tick(6000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    expect(session.getState().positionMs).toBeGreaterThan(20_000);
  });
  it('loads again at the same place when playback died in the gap', async () => {
    const { session, lab, tv } = await start();
    await settle(session.load(request()));
    await settle(session.seek(50_000));
    await tick(4000);
    lab.down.set(HOST, 'refused');
    await tick(10_000);
    tv.remoteStop();
    lab.down.clear();
    await tick(8000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    expect(tv.position()).toBeGreaterThanOrEqual(52_000);
    expect(tv.log.filter((l) => l.startsWith('SetAV'))).toHaveLength(2);
  });
  it('the Wi-Fi is away for 50 seconds and Kodi then still hangs on the dead link: plays on in the end', async () => {
    const { session, lab, tv } = await start();
    await settle(session.load(request()));
    await settle(session.seek(50_000));
    await tick(10_000);
    lab.setWifi({ connected: false });
    lab.down.set(HOST, 'timeout');
    await tick(10_000);
    tv.hang(70_000, 60_000); // what it had read is played: it waits for more, twice 30 s, and then stops
    await tick(40_000);
    expect(session.getState().connection).toBe('reconnecting');
    lab.down.clear();
    lab.setWifi({ connected: true, ip: '192.168.1.20', networkId: 'home' });
    await tick(40_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    expect(tv.position()).toBeGreaterThanOrEqual(70_000);
    expect(tv.log.filter((l) => l.startsWith('SetAV'))).toHaveLength(2);
  });
  it('finds the TV on its new port after a restart', async () => {
    const { session, lab, tv } = await start();
    await settle(session.load(request()));
    await tick(3000);
    lab.tvs.delete(HOST);
    tv.remoteStop();
    lab.tvs.set('192.168.1.50:3999', tv);
    await tick(15_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
  });
  it('Wi-Fi off and on again vs. another Wi-Fi', async () => {
    const { session, lab } = await start();
    await settle(session.load(request()));
    await tick(3000);
    lab.setWifi({ connected: false });
    expect(session.getState().connection).toBe('reconnecting');
    await tick(8000);
    lab.setWifi({ connected: true, ip: '192.168.1.20', networkId: 'home' });
    await tick(5000);
    expect(session.getState().connection).toBe('connected');
    lab.setWifi({ connected: true, ip: '10.0.0.8', networkId: 'cafe' });
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'networkChanged' });
  });
  it('a Wi-Fi that does not say yet which one it is ends nothing', async () => {
    const { session, lab } = await start();
    await settle(session.load(request()));
    await tick(3000);
    lab.setWifi({ connected: true, ip: '192.168.1.20' });
    expect(session.getState().connection).toBe('connected');
    lab.setWifi({ connected: false });
    lab.setWifi({ connected: true, ip: '192.168.1.20' });
    await tick(5000);
    expect(session.getState().connection).toBe('connected');
    lab.setWifi({ connected: true, ip: '192.168.1.20', networkId: 'home' });
    expect(session.getState().connection).toBe('connected');
    lab.setWifi({ connected: true, ip: '10.0.0.8', networkId: 'cafe' });
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'networkChanged' });
  });
  it('learns the network later when it was unknown at the start', async () => {
    const { session, lab } = await start({}, { connected: true, ip: '192.168.1.20' });
    lab.setWifi({ connected: true, ip: '192.168.1.20', networkId: 'home' });
    expect(session.getState().connection).toBe('connected');
    lab.setWifi({ connected: true, ip: '10.0.0.8', networkId: 'cafe' });
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'networkChanged' });
  });
  it('is stopped for the user at once when the TV needs half a minute to obey, and the next film plays', async () => {
    const { session, lab, tv, states } = await start();
    await settle(session.load(request()));
    await tick(5_000);
    states.length = 0;
    let stops = 0;
    const obeysAt = Date.now() + 25_000;
    lab.hooks.before = async (body) => {
      if (!body.includes('#Stop') && !/<u:Stop[ >]/.test(body)) return;
      stops++;
      if (Date.now() >= obeysAt) return;
      await new Promise((ok) => setTimeout(ok, 5_000));
      throw new LanHttpError('timeout');
    };
    const stopping = settle(session.stop());
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'idle', positionMs: 0 });
    expect(await stopping).toBe('ok');
    await tick(30_000);
    expect(tv.state.state).toBe('STOPPED'); // asked again until it did
    expect(states.every((s) => s.connection === 'connected' && s.player === 'idle' && !s.error)).toBe(true);
    const asked = stops;
    await tick(20_000);
    expect(stops).toBe(asked); // and then left alone
    expect(await settle(session.load(request()))).toBe('ok');
    await tick(5_000);
    expect(session.getState().player).toBe('playing');
  });
  it('a Stop that nobody answers because the TV is gone still ends as lost', async () => {
    const { session, lab } = await start();
    await settle(session.load(request()));
    await tick(5_000);
    lab.down.set(HOST, 'timeout');
    expect(await settle(session.stop())).toBe('ok');
    await tick(8_000);
    expect(session.getState().connection).toBe('reconnecting');
    await tick(70_000);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'lost' });
  });
  it('loads again when the TV was still hanging on a film whose sender is gone', async () => {
    const { session, tv, states } = await start();
    tv.hang(28_000, 20_000);
    await settle(session.load(request('video', { startMs: 50_000 })));
    await tick(32_000);
    expect(states.every((s) => s.connection === 'connected')).toBe(true);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    expect(tv.position()).toBeGreaterThanOrEqual(50_000); // where the new film was to start, not where the old one hung
    expect(tv.position()).toBeLessThan(65_000);
  });
  it('loads again when the TV dropped the film while it was busy, without ever running it', async () => {
    const { session, tv, states } = await start();
    tv.hang(0, 20_000);
    await settle(session.load(request('video', { startMs: 10_000 })));
    await tick(32_000);
    expect(states.every((s) => s.connection === 'connected')).toBe(true);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
    expect(tv.position()).toBeGreaterThanOrEqual(10_000);
  });
  it('loads again only once when the TV keeps hanging', async () => {
    const { session, tv } = await start();
    await settle(session.load(request()));
    await tick(5_000);
    tv.hang(5_000, 12_000);
    await tick(13_000);
    tv.hang(5_000, 12_000);
    await tick(20_000);
    expect(tv.log.filter((l) => l.startsWith('SetAV'))).toHaveLength(2);
    expect(session.getState().player).not.toBe('playing');
  });
  it.each([
    [5_000, 'playing', undefined],
    [20_000, 'idle', 'takenOver'],
  ])('the TV stops %i ms after the connection is back: %s', async (later, player, endReason) => {
    const { session, lab, tv } = await start();
    await settle(session.load(request()));
    await tick(30_000);
    lab.setWifi({ connected: false });
    lab.down.set(HOST, 'timeout');
    await tick(4000);
    lab.down.clear();
    lab.setWifi({ connected: true, ip: '192.168.1.20', networkId: 'home' });
    await tick(later);
    const at = session.getState().positionMs;
    tv.remoteStop(); // its buffer is empty, or somebody took the remote: it looks the same
    await tick(8000);
    expect(session.getState()).toMatchObject({ player, ...(endReason ? { endReason } : { connection: 'connected' }) });
    if (!endReason) expect(session.getState().positionMs).toBeGreaterThan(at);
  });
  it('asks once more when the phone slept through the 60 seconds', async () => {
    const { session, lab } = await start();
    await settle(session.load(request()));
    await tick(3000);
    lab.down.set(HOST, 'refused');
    await tick(1500);
    expect(session.getState().connection).toBe('reconnecting');
    lab.down.clear();
    jest.setSystemTime(Date.now() + 70_000); // timers frozen, clock not
    await tick(30_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
  });
});
