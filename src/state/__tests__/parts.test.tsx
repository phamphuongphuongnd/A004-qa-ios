import { act } from 'react';
import { createRoot } from 'test-renderer';

import { listDevices, rememberDevice, renameDevice } from '@/db/repos/devices';
import { makeTestDb } from '@/db/testing/testDb';
import type { FormatCheck } from '@/media/types';
import type { TargetDevice } from '@/targets/types';

import { createClock } from '../clock';
import type { CastDeps } from '../ports';
import { createMusicPlayer, type PlaylistLike } from '../musicPlayer';
import { checkForTv, resumeAction } from '../rules';
import { list, LIVING, media, World } from '../testing/fakes';
import { listTvs } from '../tvList';
import { cast, initCast, useCast, usePosition } from '../useCast';

const MIN = 60_000;

it('§3.8b what to do with a position: 10 min or more, from 1 min on, seen past 95 %', () => {
  const film = media('film');
  const at = (pos: number, dur: number | undefined) => resumeAction(film, pos, dur);
  expect([at(5 * MIN, 10 * MIN - 1), at(5 * MIN, 10 * MIN), at(5 * MIN, undefined)]).toEqual(['keep', 'save', 'keep']);
  expect([at(MIN - 1, 20 * MIN), at(MIN, 20 * MIN), at(19 * MIN, 20 * MIN), at(19 * MIN + 1, 20 * MIN)]).toEqual(['keep', 'save', 'save', 'clear']);
  expect(resumeAction(media('p', 'photo'), 5 * MIN, 20 * MIN)).toBe('keep');
});

it('§3.4 what happened on this TV outranks the table', () => {
  const c: FormatCheck = { verdict: 'unlikely', reasons: ['container'], formatKey: 'avi', profile: null };
  const good: FormatCheck = { ...c, verdict: 'good', reasons: [] };
  const test = { photo: true, video: false, audio: null, at: 1 };
  expect(checkForTv(c, true, test, media('v'))).toMatchObject({ verdict: 'good', reasons: [] });
  expect(checkForTv(c, false, null, media('v'))).toMatchObject({ verdict: 'unlikely', reasons: ['container', 'failedBefore'] });
  expect(checkForTv(good, null, test, media('v'))).toMatchObject({ verdict: 'mayNotPlay', reasons: ['failedBefore'] });
  expect(checkForTv(good, null, test, media('a', 'audio'))).toBe(good);
});

it('§3.6 / S-10 list of TVs: yours first, one line per TV, online when it answered', () => {
  const db = makeTestDb();
  const dlna: TargetDevice = { id: 'uuid:1', kind: 'dlna', name: 'Living Room TV', ip: '192.168.1.40' };
  const mine = rememberDevice(db, [LIVING], 1);
  renameDevice(db, mine.id, 'Salon');
  rememberDevice(db, [{ id: 'uuid:off', kind: 'dlna', name: 'Attic', ip: '1.1.1.1' }], 2);
  rememberDevice(db, [{ id: 'browser', kind: 'browser', name: 'Office browser' }], 3);
  const kitchen: TargetDevice = { id: 'k', kind: 'dlna', name: 'Kitchen TV', ip: '192.168.1.50' };
  const r = listTvs(listDevices(db), [kitchen, dlna, { ...LIVING, ip: '192.168.1.40' }, { ...kitchen, id: 'kc', kind: 'cast' }]);
  expect(r.yours.map((l) => [l.name, l.online, l.targets.map((t) => t.kind).join('+')])).toEqual([['Attic', false, 'dlna'], ['Salon', true, 'cast+dlna']]);
  expect(r.nearby.map((l) => [l.name, l.device, l.targets.map((t) => t.kind).join('+')])).toEqual([['Kitchen TV', null, 'cast+dlna']]);
});

it('clock: deep sleep counts as time passed, a date set back does not, small corrections are ignored', () => {
  let date = 1_000_000;
  let steady = 100;
  const c = createClock(() => date, () => steady);
  const pass = (d: number, s: number) => {
    date += d;
    steady += s;
    return c.mono();
  };
  expect(pass(1000, 1000)).toBe(1100);
  expect(pass(600_000, 1000)).toBe(1100 + 600_000); // slept 10 min
  expect(pass(-3_600_000, 1000)).toBe(1100 + 601_000); // an hour back
  expect(pass(3000, 1000)).toBe(1100 + 602_000);
  expect(c.now()).toBe(date);
});

it('§3.3 background music: loops on the phone, skips what the phone cannot play, keeps its volume', () => {
  const made: { uris: string[]; log: string[]; volume: number; tell?: (s: { currentIndex: number; playing: boolean }) => void }[] = [];
  const player = createMusicPlayer({
    prepare: async () => undefined,
    createPlaylist: (uris) => {
      const p: (typeof made)[number] = { uris, log: [], volume: 1 };
      made.push(p);
      const like: PlaylistLike = {
        get volume() {
          return p.volume;
        },
        set volume(v) {
          p.volume = v;
        },
        play: () => p.log.push('play'),
        pause: () => p.log.push('pause'),
        destroy: () => p.log.push('destroy'),
        addListener: (_e, l) => ((p.tell = l), { remove: () => p.log.push('off') }),
      };
      return like;
    },
  });
  let changes = 0;
  player.subscribe(() => changes++);
  player.setVolume(0.3);
  player.start([media('a', 'audio'), { ...media('b', 'audio'), uri: 'smb://1/b.mp3' }, { ...media('c', 'audio'), locked: true }, media('d', 'audio')]);
  expect(made[0]).toMatchObject({ uris: ['content://a', 'content://d'], volume: 0.3, log: ['play'] });
  expect(player.getState()).toMatchObject({ item: { name: 'a' }, playing: true });
  made[0]!.tell!({ currentIndex: 1, playing: true });
  expect(player.getState().item!.name).toBe('d');
  const before = changes;
  made[0]!.tell!({ currentIndex: 1, playing: true });
  expect(changes).toBe(before);
  player.pause();
  player.resume();
  player.stop();
  expect(made[0]!.log).toEqual(['play', 'pause', 'play', 'off', 'pause', 'destroy']);
  expect(player.getState()).toEqual({ item: null, playing: false, volume: 0.3 });
  player.start([]);
  player.resume();
  expect(made).toHaveLength(1);
});

it('React: a component re-renders for what it picked, not for every second of playback', async () => {
  const w = new World();
  // The hooks read the one controller of the app: make it this world's.
  const deps = (w.c as unknown as { deps: CastDeps }).deps;
  const c = initCast(deps);
  expect(cast()).toBe(c);
  let renders = 0;
  let shown = '';
  let bar = 0;
  function Status() {
    const status = useCast((s) => s.status);
    renders++;
    shown = status;
    return null;
  }
  function Bar() {
    bar = usePosition().positionMs;
    return null;
  }
  const root = createRoot();
  await act(async () => root.render(<><Status /><Bar /></>));
  expect(shown).toBe('idle');
  await act(async () => {
    void c.connect([LIVING]);
    await w.wait(500);
    c.cast(list('a'));
    await w.wait(500);
  });
  expect(shown).toBe('playing');
  const n = renders;
  await act(async () => w.wait(5000));
  expect(renders).toBe(n);
  expect(bar).toBeGreaterThan(4000);
  await act(async () => root.unmount());
});
