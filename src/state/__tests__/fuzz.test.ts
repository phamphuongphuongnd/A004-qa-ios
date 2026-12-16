/** Thousands of random taps, TV answers and network cuts: whatever the order, the session must end up coherent. */
import { seeded } from '@/queue/testing';

import { BEDROOM, LIVING, list, media, World, type Behaviour } from '../testing/fakes';

it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('random session %i', async (seed) => {
  const random = seeded(seed * 104_729);
  const pick = (n: number) => Math.floor(random() * n);
  const w = new World();
  const names = 'a b c d e f g h';
  const bad: Behaviour[] = ['ok', 'ok', 'ok', 'unsupported', 'black', 'neverReads', 'failsLater'];
  const all = () => [...w.cast.sessions, ...w.dlna.sessions];
  const actions: (() => unknown)[] = [
    () => w.c.next(), () => w.c.next(), () => w.c.previous(), () => w.c.togglePlay(), () => w.c.togglePlay(), () => w.c.seekBy(10_000), () => w.c.tryAgain(),
    () => w.c.cast(list(names), { startIndex: pick(8) }),
    () => w.c.cast([...list('p q r', 'photo'), media('v', 'video', 9000)], { startIndex: pick(4), repeat: 'all', slideshow: { seconds: 3, music: list('m', 'audio') } }),
    () => w.c.connect([LIVING], { confirmed: true }), () => w.c.connect([BEDROOM], { confirmed: true }), () => w.c.reconnect(),
    () => w.c.cancelConnect(), () => pick(3) === 0 && w.c.stopCasting(),
    () => { const e = w.s.queue.entries; if (e.length) w.c.removeFromQueue(e[pick(e.length)]!.id); },
    () => { const e = w.s.queue.entries; if (e.length) w.c.moveInQueue(e[pick(e.length)]!.id, pick(e.length)); },
    () => { const e = w.s.queue.entries; if (e.length) w.c.playEntry(e[pick(e.length)]!.id); },
    () => w.c.setShuffle(random() < 0.5), () => w.c.cycleRepeat(), () => w.c.addToQueue(list('x y')), () => w.c.playNext(list('z')), () => w.c.setVolume(random()),
    () => w.c.setSleep([15, 'endOfItem' as const, null][pick(3)]!), () => w.c.rotate(), () => w.c.setCaptionOffset(500),
    () => (w.s.prompt?.type === 'resume' ? w.c.answerResume(random() < 0.5) : w.c.tryAnyway()), () => w.c.dismissPrompt(),
    () => w.tv?.emit({ connection: 'reconnecting' }), () => w.tv?.emit({ connection: 'connected' }), () => w.tv?.emit({ connection: 'connected' }),
    () => w.tv?.emit({ player: (['playing', 'paused', 'finished', 'failed', 'idle'] as const)[pick(5)] }),
    () => w.network.change({ connected: false }), () => w.network.change({ connected: true, networkId: 'home' }), () => w.network.change({ connected: true, networkId: 'home' }),
    () => pick(4) === 0 && w.tv?.emit({ connection: 'ended', endReason: 'takenOver' }),
    () => void w.cast.behaviours.set(names.split(' ')[pick(8)]!, bad[pick(bad.length)]!),
    () => { w.server.ip = `192.168.1.${20 + pick(3)}`; w.network.change({ connected: true, ip: w.server.ip, networkId: 'home' }); },
    () => void (w.cast.loadMs = w.dlna.loadMs = pick(1500)), () => w.clock.setBack(pick(10) * 60_000), () => w.clock.freeze(pick(4) * 60_000),
  ];
  for (let i = 0; i < 600; i++) {
    const r = actions[pick(actions.length)]!();
    if (r instanceof Promise) r.catch(() => undefined);
    await w.wait([0, 0, 50, 400, 2000, 6000][pick(6)]!);
    const s = w.s;
    expect(all().filter((x) => !x.ended).length).toBeLessThanOrEqual(s.phase === 'connected' || s.phase === 'reconnecting' ? 1 : 0);
    expect(!!s.tv).toBe(s.phase === 'connected' || s.phase === 'reconnecting');
    if (s.phase === 'disconnected') expect(['idle', 'finished']).toContain(s.status);
    expect(s.queue.index).toBeLessThan(Math.max(1, s.queue.entries.length));
  }

  // Calm down: good network, good TV, nothing open. What the phone says must be what the TV does.
  w.network.change({ connected: true, networkId: 'home' });
  w.tv?.emit({ connection: 'connected' });
  w.cast.behaviours.clear();
  w.cast.loadMs = w.dlna.loadMs = 200;
  w.c.dismissPrompt();
  w.c.setSleep(null);
  await w.connect(LIVING, true);
  await w.wait(5000);
  w.c.cast(list('end1 end2'), { startIndex: 0 });
  await w.wait(8000);
  expect(w.s).toMatchObject({ phase: 'connected', status: 'playing', problem: null });
  expect(w.tv.loads.at(-1)!.item.name).toBe('end1');
  expect(w.tv.state.player).toBe('playing');
  expect(w.server.files.size).toBe(1);
  expect(all().some((x) => x.overlapped)).toBe(false);
  await w.c.stopCasting();
  await w.wait(3000);
  expect([all().filter((x) => !x.ended).length, w.server.running, w.host.on, w.host.keys, w.clock.waiting]).toEqual([0, null, false, null, 0]);
  expect(w.errors.filter((e) => /TypeError|undefined|used after end/.test(e))).toEqual([]);
});
