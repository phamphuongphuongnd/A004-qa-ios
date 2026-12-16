/** The queue controller (lane L3) driving this session, as in the app: only the SDK, the server and the files are fake. */
import { makeTestDb } from '@/db/testing/testDb';
import type { MediaItem } from '@/media/types';
import { CastController } from '@/state/castController';
import { systemClock } from '@/state/clock';
import { FakeHost, FakeMusic, LIVING, list, World } from '@/state/testing/fakes';

import { CastProvider } from '../provider';
import { FakeCast, type TvQuirks } from '../testing';

const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000, doNotFake: ['setImmediate'] }));
afterEach(() => jest.useRealTimers());

async function setup(quirks: Partial<TvQuirks> = {}) {
  const tv = new FakeCast(quirks);
  const world = new World(makeTestDb());
  const errors: string[] = [];
  let n = 0;
  const c = new CastController({
    db: makeTestDb(),
    clock: systemClock,
    random: () => 0.5,
    server: world.server,
    host: new FakeHost(),
    music: new FakeMusic(),
    network: tv.net,
    media: {
      check: async () => ({ verdict: 'good', reasons: [], formatKey: 'mp4/h264/aac', profile: null }),
      prepare: async ({ item }) => {
        const url = world.server.publish({ fileName: `${++n}-${item.name}` });
        return { url, mime: 'x/y', release: () => world.server.unpublish(url) };
      },
    },
    providers: { cast: new CastProvider(() => tv, () => tv.net, () => world.server) },
    onError: (where, e) => errors.push(`${where}: ${String(e)}`),
  });
  // The TV reads each file to its end, as the real server would report it.
  tv.server.onFetch((e) => world.server.read(e.url));
  const connecting = c.connect([{ ...LIVING, id: 'tv1' }]);
  await tick(2_000);
  expect(await connecting).toBe('connected');
  const cast = async (items: MediaItem[]) => {
    c.cast(items);
    await tick(1_500);
  };
  const now = () => c.getSnapshot().queue.entries[c.getSnapshot().queue.index]?.item.name;
  return { tv, c, cast, now, errors, snap: () => c.getSnapshot() };
}

describe('the queue on a Cast TV', () => {
  it('plays one film after another, then "Queue finished"', async () => {
    const { c, cast, now, snap, errors } = await setup({ durationMs: 6_000 });
    await cast(list('a b', 'video', 6_000));
    expect(snap().status).toBe('playing');
    expect(now()).toBe('a');
    await tick(7_000);
    expect(now()).toBe('b');
    expect(snap().status).toBe('playing');
    await tick(8_000);
    expect(snap()).toMatchObject({ phase: 'connected', status: 'finished', problem: null });
    expect(errors).toEqual([]);
    void c.stopCasting();
    await tick(2_000);
  });

  it('Next pressed many times: only the last one stays on', async () => {
    const { tv, c, cast, now, snap } = await setup();
    await cast(list('a b c d e', 'video', 60_000));
    for (let i = 0; i < 4; i++) c.next();
    await tick(3_000);
    expect(now()).toBe('e');
    expect(tv.media?.url).toMatch(/-e$/);
    expect(snap()).toMatchObject({ status: 'playing', problem: null });
  });

  it('photos move on by themselves', async () => {
    const { cast, now, snap } = await setup();
    await cast(list('p q r', 'photo'));
    expect(now()).toBe('p');
    await tick(5_500);
    expect(now()).toBe('q');
    expect(snap().problem).toBeNull();
  });

  it('a file this TV cannot decode: E-06 with the reason, then the next one', async () => {
    const { tv, cast, now, snap } = await setup({ failLoad: { code: 104, read: true } });
    await cast(list('a b', 'video', 60_000));
    expect(snap()).toMatchObject({ status: 'failed', problem: { code: 'E-06', reason: 'unsupported' } });
    tv.quirks.failLoad = null;
    await tick(4_000);
    expect(now()).toBe('b');
    expect(snap().status).toBe('playing');
  });

  it('another app takes the TV: told once, no error', async () => {
    const { tv, cast, snap } = await setup();
    await cast(list('a', 'video', 60_000));
    tv.otherApp();
    await tick(500);
    expect(snap()).toMatchObject({ phase: 'disconnected', problem: { code: 'takenOver' } });
  });

  it('Wi-Fi gone for 45 seconds: goes on; for good: E-04, and "Reconnect" continues', async () => {
    const { tv, c, cast, now, snap } = await setup();
    await cast(list('a', 'video', 180_000));
    tv.suspend();
    await tick(45_000);
    expect(snap().phase).toBe('reconnecting');
    tv.resume();
    await tick(1_500);
    expect(snap()).toMatchObject({ phase: 'connected', status: 'playing' });
    tv.suspend();
    await tick(63_000);
    expect(snap()).toMatchObject({ phase: 'disconnected', problem: { code: 'E-04' } });
    const again = c.reconnect();
    await tick(3_000);
    expect(await again).toBe('connected');
    expect(now()).toBe('a');
    expect(snap().status).toBe('playing');
    expect(tv.media?.startMs).toBeGreaterThan(10_000);
  });

  it('"Stop casting" is done within 2 seconds and leaves nothing on the TV', async () => {
    const { tv, c, cast, snap } = await setup();
    await cast(list('a', 'video', 60_000));
    let done = false;
    void c.stopCasting().then(() => (done = true));
    await tick(2_000);
    expect(done).toBe(true);
    expect(snap().phase).toBe('disconnected');
    expect(tv).toMatchObject({ media: null, session: 'none' });
  });
});
