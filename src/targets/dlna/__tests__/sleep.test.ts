import type { TargetState } from '../../types';
import { AwakeClock } from '../awakeClock';
import { DlnaProvider } from '../provider';
import { createLab, request } from '../testing';

const HOST = '192.168.1.50:2047';
const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
/** The phone sleeps: the clock goes on, no timer fires. They are all late when it wakes up. */
const sleep = (ms: number) => jest.setSystemTime(Date.now() + ms);
const MINUTE = 60_000;

beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => jest.useRealTimers());

async function playing(quirks: object = {}) {
  const lab = createLab();
  const tv = lab.addTv({ durationMs: 60 * MINUTE, ...quirks });
  const provider = new DlnaProvider(() => lab.net, () => lab.http, () => Date.now());
  const connecting = provider.connect({ id: String(tv.quirks.udn), kind: 'dlna', name: 'TV', descriptionUrl: `http://${HOST}/` }, new AbortController().signal);
  await tick(300);
  const session = await connecting;
  const states: TargetState[] = [];
  const loading = session.load(request());
  await tick(500);
  await loading;
  await tick(4000);
  session.subscribe((s) => states.push(s));
  return { lab, tv, session, states };
}

it('counts only the time awake, whoever asks first after waking up', () => {
  let now = 0;
  const woke = jest.fn();
  const c = new AwakeClock(() => now, woke);
  now = 1000;
  expect(c.awake()).toBe(1000);
  now += 3000; // busy, not asleep
  expect(c.awake()).toBe(4000);
  now += 600_000;
  expect([c.awake(), c.awake()]).toEqual([5000, 5000]);
  expect(woke).toHaveBeenCalledTimes(1);
  c.stop();
});

it('sleeps 10 minutes in the middle of a film: nothing happened', async () => {
  const { session, states } = await playing();
  sleep(10 * MINUTE);
  await tick(3000);
  expect(states.filter((s) => s.connection !== 'connected')).toEqual([]);
  expect(session.getState().player).toBe('playing');
  expect(session.getState().positionMs).toBeGreaterThan(10 * MINUTE);
});

it('the film ends while the app sleeps: finished, not stopped by somebody', async () => {
  const { session } = await playing({ durationMs: 5 * MINUTE });
  sleep(10 * MINUTE);
  await tick(6000);
  expect(session.getState()).toMatchObject({ connection: 'connected', player: 'finished' });
});

it('sleep is not part of the 60 seconds of silence', async () => {
  const { session, lab } = await playing();
  lab.down.set(HOST, 'refused');
  await tick(10_000);
  expect(session.getState().connection).toBe('reconnecting');
  sleep(10 * MINUTE);
  await tick(42_000);
  expect(session.getState().connection).toBe('reconnecting');
  await tick(12_000);
  expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'lost' });
});

it.each([true, false])('falls asleep with the 60 seconds nearly over: asks once more, TV there: %s', async (there) => {
  const { session, lab } = await playing();
  lab.down.set(HOST, 'refused');
  await tick(60_000);
  expect(session.getState().connection).toBe('reconnecting');
  if (there) lab.down.clear();
  const before = lab.seen.requests;
  sleep(10 * MINUTE);
  await tick(4000);
  expect(lab.seen.requests).toBeGreaterThan(before);
  expect(session.getState().connection).toBe(there ? 'connected' : 'ended');
});

it('falls asleep while the TV opens the file: no timeout on waking up', async () => {
  const { session } = await playing();
  const loading = session.load(request('audio'));
  await tick(50);
  sleep(10 * MINUTE);
  await tick(500);
  await loading;
  await tick(3000);
  expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
});

it('photos that the TV calls STOPPED stay, also over a sleep', async () => {
  const { session } = await playing({ photoStops: true });
  const loading = session.load(request('photo'));
  await tick(1200);
  await loading;
  await tick(1000);
  sleep(10 * MINUTE);
  await tick(5000);
  expect(session.getState()).toMatchObject({ connection: 'connected', player: 'playing' });
});
