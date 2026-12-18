/** The real cast controller on a real DLNA session, with a TV that hangs: what the user gets to see (product.md E-09). */
import { CastController } from '@/state/castController';
import type { ProblemCode } from '@/state/castTypes';
import { systemClock } from '@/state/clock';
import { list, World } from '@/state/testing/fakes';

import type { TargetDevice } from '../../types';
import { LanHttpError } from '@/net/http';
import { setNativeTimers } from '@/platform/timers';
import { DlnaProvider } from '../provider';
import { createLab } from '../testing';

const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => jest.useRealTimers());

async function start(quirks: object = {}) {
  const w = new World();
  Object.defineProperty(w, 'clock', { value: systemClock });
  const lab = createLab();
  const tv = lab.addTv(quirks);
  const provider = new DlnaProvider(() => lab.net, () => lab.http);
  const c = new CastController({
    db: w.db, clock: systemClock, random: () => 0.5, server: w.server, host: w.host, media: w.media, music: w.music, network: w.network,
    providers: { dlna: provider },
  });
  const device: TargetDevice = { id: String(tv.quirks.udn), kind: 'dlna', name: 'TV', ip: '192.168.1.50', descriptionUrl: 'http://192.168.1.50:2047/' };
  const t0 = Date.now();
  const problems: [number, ProblemCode | null][] = [];
  c.subscribe(() => {
    const code = c.getSnapshot().problem?.code ?? null;
    if (code !== (problems[problems.length - 1]?.[1] ?? null)) problems.push([Date.now() - t0, code]);
  });
  const connecting = c.connect([device], { confirmed: true });
  await tick(1_000);
  expect(await connecting).toBe('connected');
  return { w, lab, tv, c, problems };
}

it('a film sent to a TV that hangs: E-09 within seconds, gone again when it plays after all', async () => {
  const { w, tv, c, problems } = await start();
  tv.hang(0, 30_000);
  c.cast(list('a b'), { startIndex: 0 });
  await tick(15_000);
  expect(c.getSnapshot()).toMatchObject({ phase: 'connected', problem: { code: 'E-09' } });
  await tick(20_000);
  for (const url of w.server.files) w.server.read(url); // the TV is free and reads the file
  await tick(10_000);
  expect(c.getSnapshot()).toMatchObject({ phase: 'connected', status: 'playing', problem: null });
  expect(tv.state.state).toBe('PLAYING');
  expect(problems.map((p) => p[1])).toEqual(['E-09', null]);
});

it('Stop casting is over for the user at once, however long the TV takes', async () => {
  const { lab, c, problems } = await start();
  c.cast(list('a b'), { startIndex: 0 });
  await tick(8_000);
  expect(c.getSnapshot().status).toBe('playing');
  lab.hooks.before = async (body) => {
    if (!/<u:Stop[ >]/.test(body)) return;
    await new Promise((ok) => setTimeout(ok, 1_500));
    throw new LanHttpError('timeout');
  };
  const done = c.stopCasting();
  expect(c.getSnapshot()).toMatchObject({ phase: 'disconnected', status: 'idle', problem: null });
  await tick(3_000);
  await done;
  expect(problems).toEqual([]);
});

describe('the app stopped in the background while the TV went off and on (L-05, A13 + Kodi 18/12)', () => {
  /** Android stops the app's JS: the clock goes on, no timer fires, nothing is asked. */
  const away = (ms: number) => jest.setSystemTime(Date.now() + ms);
  const sent = (log: string[]) => log.filter((l) => /^(SetAVTransportURI|Play)\b/.test(l));
  async function slideshow() {
    const s = await start();
    s.c.startSlideshow(list('p1 p2 p3', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
    for (let i = 0; i < 8; i++) {
      await tick(1_000);
      for (const url of s.w.server.files) s.w.server.read(url); // the TV reads every photo it gets
    }
    expect(s.c.getSnapshot()).toMatchObject({ phase: 'connected', status: 'playing', problem: null });
    return s;
  }

  it('off 99 s and on again before the app comes back: E-04 at once, nothing sent to it, the notification goes', async () => {
    const { w, lab, c } = await slideshow();
    away(99_000);
    const fresh = lab.addTv(); // Kodi started again: nothing on it
    await tick(5_000);
    expect(c.getSnapshot()).toMatchObject({ phase: 'disconnected', problem: { code: 'E-04' } });
    expect(sent(fresh.log)).toEqual([]);
    expect(w.host.on).toBe(false);
  });

  it('still off when the app comes back: E-04 within 15 s, nothing sent', async () => {
    const { w, lab, c } = await slideshow();
    lab.down.set('192.168.1.50:2047', 'refused');
    away(99_000);
    await tick(16_000);
    expect(c.getSnapshot()).toMatchObject({ phase: 'disconnected', problem: { code: 'E-04' } });
    expect(w.host.on).toBe(false);
  });

  it('the TV was there all the time: the slideshow goes on, no E-04', async () => {
    const { tv, c } = await slideshow();
    const before = sent(tv.log).length;
    away(3 * 60_000);
    for (let i = 0; i < 8; i++) await tick(1_000);
    expect(c.getSnapshot()).toMatchObject({ phase: 'connected', problem: null });
    expect(sent(tv.log).length).toBeGreaterThan(before);
  });
});

describe('Android in the background: the JS timers stand still (no VSYNC), the native ones go on (A13 18/12)', () => {
  /** What the app does in the background on that phone: `setTimeout` of JS never fires. */
  let background: () => void;
  beforeEach(() => {
    const set = globalThis.setTimeout;
    const clear = globalThis.clearTimeout;
    const pending = new Map<number, ReturnType<typeof set>>();
    let listener: (e: { id: number }) => void = () => {};
    setNativeTimers({
      setTimer: (id, ms) => pending.set(id, set(() => (pending.delete(id), listener({ id })), ms)),
      clearTimer: (id) => (clear(pending.get(id)), pending.delete(id)),
      addListener: (_e, l) => ((listener = l), { remove: () => (listener = () => {}) }),
    });
    background = () => {
      jest.spyOn(globalThis, 'setTimeout').mockImplementation((() => 0) as never);
      jest.spyOn(globalThis, 'setInterval').mockImplementation((() => 0) as never);
    };
  });
  afterEach(() => {
    jest.restoreAllMocks();
    setNativeTimers(null);
  });
  const loads = (log: string[]) => log.filter((l) => l.startsWith('SetAVTransportURI')).length;

  it('the slideshow goes on, a photo every 5 s', async () => {
    const { w, tv, c } = await start();
    c.startSlideshow(list('p1 p2 p3', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
    for (let i = 0; i < 3; i++) {
      await tick(1_000);
      for (const url of w.server.files) w.server.read(url);
    }
    background();
    const before = loads(tv.log);
    for (let i = 0; i < 30; i++) {
      await tick(1_000);
      for (const url of w.server.files) w.server.read(url);
    }
    expect(loads(tv.log) - before).toBeGreaterThanOrEqual(5);
    expect(c.getSnapshot()).toMatchObject({ phase: 'connected', status: 'playing', problem: null });
  });

  it('a film that ends on the TV: the next item, found by asking the TV', async () => {
    const { w, c } = await start({ durationMs: 8_000 });
    c.cast(list('a b'), { startIndex: 0 });
    await tick(2_000);
    for (const url of w.server.files) w.server.read(url);
    background();
    for (let i = 0; i < 20; i++) {
      await tick(1_000);
      for (const url of w.server.files) w.server.read(url);
    }
    expect(c.getSnapshot().queue.index).toBe(1);
  });

  it('a TV gone for 60 s in the middle of a long film: E-04, the notification goes', async () => {
    const { w, lab, c } = await start({ durationMs: 3_600_000 }); // only asking the TV can tell
    c.cast(list('a b'), { startIndex: 0 });
    await tick(3_000);
    for (const url of w.server.files) w.server.read(url);
    background();
    await tick(3_000); // what was on its way before is answered
    lab.down.set('192.168.1.50:2047', 'refused');
    await tick(75_000);
    expect(c.getSnapshot()).toMatchObject({ phase: 'disconnected', problem: { code: 'E-04' } });
    expect(w.host.on).toBe(false);
  });
});
