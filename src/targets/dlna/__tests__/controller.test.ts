/** The real cast controller on a real DLNA session, with a TV that hangs: what the user gets to see (product.md E-09). */
import { CastController } from '@/state/castController';
import type { ProblemCode } from '@/state/castTypes';
import { systemClock } from '@/state/clock';
import { list, World } from '@/state/testing/fakes';

import type { TargetDevice } from '../../types';
import { LanHttpError } from '@/net/http';
import { DlnaProvider } from '../provider';
import { createLab } from '../testing';

const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
beforeEach(() => jest.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => jest.useRealTimers());

async function start() {
  const w = new World();
  Object.defineProperty(w, 'clock', { value: systemClock });
  const lab = createLab();
  const tv = lab.addTv();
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
