/** Repositories against a real SQLite with the app's migrations (rules: product.md §3.6, §3.8b, §3.10, §7). */
import type { MediaItem, MediaKind } from '@/media/types';
import { createQueue, currentEntry, moveEntry, playNext, removeEntry, setShuffle, type Queue } from '@/queue/queue';
import type { RemoteDevice } from '@/remotes/types';
import type { TargetDevice } from '@/targets/types';

import { rawRun, rawValue } from '../../raw';
import { makeTestDb } from '../../testing/testDb';
import type { AppDb } from '../../types';
import { setBulkHook } from '../common';
import {
  deviceName, findDevice, forgetDevice, formatMemoryOf, formatPlayed, getDevice, hideBetaNote, lastUsedTv, listDevices, pickTarget, rememberDevice,
  rememberFormat, rememberRemote, renameDevice, saveTestResult, setPreferredKind, setRemoteMode,
} from '../devices';
import { addFavorites, favoriteKeys, isFavorite, listFavorites, removeFavorite, toggleFavorite } from '../favorites';
import { addNetworkFolder, checkNetworkFolder, deleteNetworkFolder, getNetworkFolder, listNetworkFolders, updateNetworkFolder } from '../networkFolders';
import {
  addToPlaylist, checkPlaylistName, createPlaylist, deletePlaylist, getPlaylist, listPlaylistItems, listPlaylists, movePlaylistItem, removeMissingItems,
  removePlaylistItem, renamePlaylist, restorePlaylistItem,
} from '../playlists';
import { QueueStore } from '../queue';
import { addRecent, clearRecents, listRecents, removeRecent } from '../recents';
import { clearResume, getResume, getRotation, RESUME_LIMIT, resumeProgress, saveResume, setRotation, trimResume } from '../resume';
import { getSettings, setSettings } from '../settings';

const item = (n: number | string, kind: MediaKind = 'photo', more: Partial<MediaItem> = {}): MediaItem => ({ key: `library:${n}`, kind, source: 'library', uri: `content://${n}`, name: `It's "${n}".jpg`, ...more });
const items = (n: number) => Array.from({ length: n }, (_, i) => item(i));
const written = (db: AppDb, fn: () => void) => {
  const n = () => Number(rawValue<number>(db, 'select total_changes()'));
  const before = n();
  fn();
  return n() - before;
};
let db: AppDb;
beforeEach(() => {
  db = makeTestDb();
});

const cast: TargetDevice = { id: 'c1', kind: 'cast', name: 'Kitchen TV', ip: '192.168.1.40', brand: 'Sony' };
const dlna: TargetDevice = { id: 'uuid:d1', kind: 'dlna', name: 'Kitchen TV', ip: '192.168.1.40', descriptionUrl: 'http://192.168.1.40/d.xml' };
const remote: RemoteDevice = { id: 'sam-1', brand: 'samsung', name: 'Samsung TV', ip: '192.168.1.40' };

describe('§3.6 remembered TVs', () => {
  it('§3.6 the ways of one TV (same name + IP) share a row, Cast first; another name or IP is another TV', () => {
    const a = rememberDevice(db, [dlna], 1);
    const b = rememberDevice(db, [cast], 2);
    expect(b.id).toBe(a.id);
    expect(b.targets.map((t) => t.kind)).toEqual(['cast', 'dlna']);
    expect(pickTarget(b.targets)!.kind).toBe('cast');
    expect(pickTarget(b.targets, 'dlna')!.id).toBe('uuid:d1');
    expect(rememberDevice(db, [{ ...dlna, id: 'uuid:d2', ip: '192.168.1.41' }], 3).id).not.toBe(a.id);
    expect(rememberDevice(db, [{ ...dlna, id: 'uuid:d3', name: 'Other' }], 4).id).not.toBe(a.id);
    expect(listDevices(db)).toHaveLength(3);
  });

  it('§3.6 the same device with a new IP or name stays one row; the user name and what is known stay', () => {
    const a = rememberDevice(db, [cast, dlna], 1);
    renameDevice(db, a.id, '  Mum’s TV ');
    setPreferredKind(db, a.id, 'dlna');
    const b = rememberDevice(db, [{ id: 'c1', kind: 'cast', name: 'Kitchen', ip: '192.168.1.77' }], 2);
    expect(b).toMatchObject({ id: a.id, name: 'Kitchen', customName: 'Mum’s TV', ip: '192.168.1.77', brand: 'Sony', preferredKind: 'dlna' });
    expect(b.targets).toHaveLength(2);
    expect(deviceName(b)).toBe('Mum’s TV');
    renameDevice(db, a.id, '   ');
    expect(deviceName(getDevice(db, a.id)!)).toBe('Kitchen');
    renameDevice(db, a.id, 'x'.repeat(90));
    expect(getDevice(db, a.id)!.customName).toHaveLength(60);
  });

  it('§3.6 browser and AirPlay are never merged by name + IP', () => {
    rememberDevice(db, [cast], 1);
    rememberDevice(db, [{ id: 'browser', kind: 'browser', name: 'Kitchen TV', ip: '192.168.1.40' }], 2);
    expect(listDevices(db)).toHaveLength(2);
    expect(findDevice(db, [{ id: 'airplay', kind: 'airplay', name: 'Kitchen TV', ip: '192.168.1.40' }])).toBeNull();
  });

  it('§3.6 last used first, also after the clock was set back; "Reconnect" never offers a browser', () => {
    rememberDevice(db, [{ ...cast, id: 'c9', name: 'Old', ip: '1.1.1.1' }], 5_000_000);
    const b = rememberDevice(db, [cast], 1000);
    expect(listDevices(db).map((d) => d.name)).toEqual(['Kitchen TV', 'Old']);
    rememberDevice(db, [{ id: 'browser', kind: 'browser', name: 'Office browser' }], 2000);
    expect(lastUsedTv(db)!.id).toBe(b.id);
  });

  it('§3.11 the remote joins the TV with its IP; forgetting one side keeps the other', () => {
    const tv = rememberDevice(db, [cast], 1);
    expect(rememberRemote(db, remote, 2).id).toBe(tv.id);
    expect(rememberRemote(db, { ...remote, ip: '192.168.1.50' }, 3)).toMatchObject({ id: tv.id, ip: '192.168.1.50' });
    setRemoteMode(db, tv.id, 'touchpad');
    hideBetaNote(db, tv.id);
    setSettings(db, { currentRemoteId: tv.id, formatWarningsOff: [tv.id, 'other'] });
    rememberFormat(db, tv.id, 'f', true, 1);

    forgetDevice(db, tv.id, 'cast');
    expect(getDevice(db, tv.id)).toMatchObject({ targets: [], remote: { id: 'sam-1' }, remoteMode: 'touchpad', betaNoteHidden: true });
    expect(formatMemoryOf(db, tv.id).size).toBe(0);
    expect(getSettings(db)).toMatchObject({ currentRemoteId: tv.id, formatWarningsOff: ['other'] });
    expect(lastUsedTv(db)).toBeNull();

    expect(rememberDevice(db, [{ ...cast, ip: '192.168.1.50' }], 4).id).toBe(tv.id);
    forgetDevice(db, tv.id, 'remote');
    expect(getDevice(db, tv.id)).toMatchObject({ remote: null, remoteMode: 'buttons', betaNoteHidden: false });
    expect(getSettings(db).currentRemoteId).toBeNull();
    forgetDevice(db, tv.id);
    expect(getDevice(db, tv.id)).toBeNull();
    forgetDevice(db, tv.id); // twice is harmless
  });

  it('§3.4 what played on a TV is remembered; one later failure does not undo it', () => {
    const { id } = rememberDevice(db, [cast], 1);
    expect(formatPlayed(db, id, 'mkv/hevc/ac3')).toBeNull();
    rememberFormat(db, id, 'mkv/hevc/ac3', false, 1);
    expect(formatPlayed(db, id, 'mkv/hevc/ac3')).toBe(false);
    rememberFormat(db, id, 'mkv/hevc/ac3', true, 2);
    rememberFormat(db, id, 'mkv/hevc/ac3', false, 3);
    expect(formatPlayed(db, id, 'mkv/hevc/ac3')).toBe(true);
    rememberFormat(db, 'forgotten', 'x', true, 4); // the TV was forgotten while it played
    saveTestResult(db, id, { photo: true, video: false, audio: null, at: 9 });
    expect(getDevice(db, id)!.testResult).toEqual({ photo: true, video: false, audio: null, at: 9 });
  });
});

it('S-20 favorites: newest first, several at once, toggling', () => {
  addFavorites(db, [item('a'), item('b', 'video')], 10);
  addFavorites(db, [item('b', 'video'), item('c', 'audio')], 20);
  expect(listFavorites(db).map((f) => f.item.key)).toEqual(['library:c', 'library:a', 'library:b']);
  expect(listFavorites(db, 'video').map((f) => f.item)).toEqual([item('b', 'video')]);
  expect(toggleFavorite(db, item('a'), 30)).toBe(false);
  expect(toggleFavorite(db, item('a'), 30)).toBe(true);
  expect([...favoriteKeys(db)].sort()).toEqual(['library:a', 'library:b', 'library:c']);
  removeFavorite(db, 'library:a');
  expect(isFavorite(db, 'library:a')).toBe(false);
});

describe('§3.10 Recent', () => {
  it('§3.10 keeps the newest 100, no duplicates: casting again moves the item to the top', () => {
    for (let i = 0; i < 120; i++) addRecent(db, item(i), 'Living Room TV', 1000 + i);
    addRecent(db, item(50), 'Bedroom', 5000);
    const r = listRecents(db);
    expect(r).toHaveLength(100);
    expect(r[0]).toMatchObject({ itemKey: 'library:50', deviceName: 'Bedroom', playedAt: 5000, item: item(50) });
    expect(new Set(r.map((x) => x.itemKey)).size).toBe(100);
    expect(r.at(-1)!.itemKey).toBe('library:20');
    removeRecent(db, 'library:50');
    expect(listRecents(db)).toHaveLength(99);
    clearRecents(db);
    expect(listRecents(db)).toEqual([]);
  });

  it('§3.10 clock set back: the item just cast is still first and is not trimmed', () => {
    for (let i = 0; i < 100; i++) addRecent(db, item(i), null, 9_000_000 + i);
    addRecent(db, item('new'), null, 1000);
    addRecent(db, item('newer'), null, 1000);
    const r = listRecents(db);
    expect(r.slice(0, 3).map((x) => x.itemKey)).toEqual(['library:newer', 'library:new', 'library:99']);
    expect(r).toHaveLength(100);
    expect(r.every((x) => x.playedAt <= 1000)).toBe(true);
  });
});

describe('§3.10 playlists', () => {
  const make = (name: string, n = 0, now = 1) => {
    const r = createPlaylist(db, name, items(n), now);
    if (!r.ok) throw new Error(r.error);
    return r;
  };
  const order = (id: string) => listPlaylistItems(db, id).map((e) => e.item.key.slice(8)).join(' ');

  it('§3.10 names: 1–60 characters, unique whatever the case or the spaces around', () => {
    const { id } = make(' Sunday dinner ');
    expect(getPlaylist(db, id)!.name).toBe('Sunday dinner');
    expect(createPlaylist(db, 'SUNDAY dinner', [], 1)).toEqual({ ok: false, error: 'taken' });
    expect(checkPlaylistName(db, '  ')).toBe('empty');
    expect(checkPlaylistName(db, '🎬'.repeat(60))).toBeNull();
    expect(checkPlaylistName(db, '🎬'.repeat(61))).toBe('tooLong');
    make('Été');
    expect(checkPlaylistName(db, 'été')).toBe('taken');
    expect(renamePlaylist(db, id, 'sunday DINNER', 2)).toEqual({ ok: true });
    expect(renamePlaylist(db, id, 'été', 2)).toEqual({ ok: false, error: 'taken' });
    expect(getPlaylist(db, id)!.name).toBe('sunday DINNER');
  });

  it('§3.10 at most 5,000 items: the rest is left out and counted', () => {
    const r = make('Big', 5003);
    expect([r.added, r.dropped]).toEqual([5000, 3]);
    expect(addToPlaylist(db, r.id, [item('x')], 2)).toEqual({ added: 0, dropped: 1, fit: 'full' });
    expect(getPlaylist(db, r.id)!.count).toBe(5000);
  });

  it('S-20 summaries: count and the first 4 items for the cover, last changed first', () => {
    const a = make('A', 6, 1);
    make('B', 0, 2);
    expect(listPlaylists(db).map((p) => [p.name, p.count, p.cover.length])).toEqual([['B', 0, 0], ['A', 6, 4]]);
    addToPlaylist(db, a.id, [item('x'), item('x')], 3);
    expect(listPlaylists(db)[0]).toMatchObject({ name: 'A', count: 8, cover: items(4) });
    expect(order(a.id)).toBe('0 1 2 3 4 5 x x');
  });

  it('S-21 moving one item writes one row (plus the playlist date), at both ends and in between', () => {
    const { id } = make('M', 5);
    const at = (n: number) => listPlaylistItems(db, id)[n]!.id;
    const cases: [number, number, string][] = [[0, 2, '1 2 0 3 4'], [4, 0, '4 1 2 0 3'], [1, 4, '4 2 0 3 1'], [2, 99, '4 2 3 1 0'], [3, 3, '4 2 3 1 0']];
    for (const [from, to, want] of cases) {
      const entry = at(from);
      expect(written(db, () => movePlaylistItem(db, id, entry, to, 9))).toBe(2);
      expect(order(id)).toBe(want);
    }
    movePlaylistItem(db, id, 'nope', 1, 9);
    expect(order(id)).toBe('4 2 3 1 0');
  });

  it('S-21 200 moves into the same gap: still in order', () => {
    const { id } = make('Gap', 4);
    for (let i = 0; i < 201; i++) movePlaylistItem(db, id, listPlaylistItems(db, id)[3]!.id, 1, 9);
    expect(order(id)).toBe('0 1 2 3');
  });

  it('S-21 Remove + Undo; "Remove missing items" only takes the files named', () => {
    const { id } = make('R', 5);
    const gone = removePlaylistItem(db, listPlaylistItems(db, id)[2]!.id, 2)!;
    expect(order(id)).toBe('0 1 3 4');
    expect(restorePlaylistItem(db, gone, 3)).toBe(true);
    expect(order(id)).toBe('0 1 2 3 4');
    addToPlaylist(db, id, [item(1)], 4);
    expect(removeMissingItems(db, id, ['library:1', 'library:4', 'library:77'], 5)).toBe(3);
    expect(order(id)).toBe('0 2 3');
    expect(removeMissingItems(db, id, [], 5)).toBe(0);
    deletePlaylist(db, id);
    expect(restorePlaylistItem(db, gone, 6)).toBe(false);
    expect(rawValue(db, 'select count(*) from playlist_items')).toBe(0);
  });

  it('thousands of rows reach the screens as one change', () => {
    const log: string[] = [];
    setBulkHook({ suspend: () => (log.push('suspend'), () => void log.push('resume')), changed: (t) => log.push(t.join('+')) });
    make('Small', 10);
    expect(log).toEqual([]);
    make('Large', 1000);
    expect(log).toEqual(['suspend', 'playlists+playlist_items', 'resume']);
    setBulkHook(null);
  });
});

it('§3.8b resume positions: saved, updated, cleared, part seen; rotation per file', () => {
  saveResume(db, 'a', { positionMs: 100.6, durationMs: 1000 }, 1);
  saveResume(db, 'a', { positionMs: 250, durationMs: 1000 }, 2);
  expect(getResume(db, 'a')).toEqual({ positionMs: 250, durationMs: 1000 });
  expect(resumeProgress(db)).toEqual(new Map([['a', 0.25]]));
  clearResume(db, 'a');
  expect(getResume(db, 'a')).toBeNull();
  for (let i = 0; i < RESUME_LIMIT + 5; i++) saveResume(db, `k${i}`, { positionMs: 1, durationMs: 2 }, i);
  trimResume(db);
  expect([resumeProgress(db).size, getResume(db, 'k4'), getResume(db, 'k5')?.positionMs]).toEqual([RESUME_LIMIT, null, 1]);

  expect(getRotation(db, 'a')).toBe(0);
  setRotation(db, 'a', 90);
  setRotation(db, 'a', 180);
  expect(getRotation(db, 'a')).toBe(180);
  setRotation(db, 'a', 0);
  expect(rawValue(db, 'select count(*) from rotations')).toBe(0);
});

it('S-09 network folders: what people paste is cleaned, both required boxes are reported', () => {
  expect(checkNetworkFolder({ host: ' ', share: '' })).toEqual({ ok: false, missing: ['host', 'share'] });
  expect(checkNetworkFolder({ host: '192.168.1.20', share: ' ' })).toEqual({ ok: false, missing: ['share'] });
  const ok = (i: Parameters<typeof checkNetworkFolder>[0]) => {
    const r = checkNetworkFolder(i);
    if (!r.ok) throw new Error(r.missing.join());
    return r.value;
  };
  expect(ok({ host: 'smb://nas/', share: '/Movies/2026/', userName: ' ' })).toEqual({ host: 'nas', share: 'Movies', path: '2026', userName: null, name: 'Movies' });
  expect(ok({ host: '\\\\NAS\\Movies\\Kids', share: '' })).toMatchObject({ host: 'NAS', share: 'Movies', path: 'Kids' });
  const id = addNetworkFolder(db, ok({ host: 'nas', share: 'Movies', userName: 'ana', name: 'Home NAS' }), 1);
  expect(getNetworkFolder(db, id)).toEqual({ id, host: 'nas', share: 'Movies', path: '', userName: 'ana', name: 'Home NAS', createdAt: 1 });
  updateNetworkFolder(db, id, ok({ host: 'nas2', share: 'Movies' }));
  expect(listNetworkFolders(db)).toMatchObject([{ host: 'nas2', name: 'Movies', userName: null }]);
  deleteNetworkFolder(db, id);
  expect(listNetworkFolders(db)).toEqual([]);
});

describe('§3.1 the queue survives a restart', () => {
  const random = () => 0.37;
  const same = (a: Queue, b: Queue) => {
    expect(b.entries.map((e) => [e.item, e.pos, e.original])).toEqual(a.entries.map((e) => [e.item, e.pos, e.original]));
    expect([b.index, b.repeat, b.shuffle]).toEqual([a.index, a.repeat, a.shuffle]);
  };

  it('§3.1 items, order, place, repeat and shuffle come back; an edit writes only what moved', () => {
    const store = new QueueStore(db);
    expect(store.load().queue.entries).toEqual([]);
    let q = createQueue(items(50), { startIndex: 7, repeat: 'all' }, random).queue;
    expect(store.save(q, 12_345.4)).toBe(50);
    const again = new QueueStore(db).load();
    same(q, again.queue);
    expect(again.positionMs).toBe(12_345);

    const step = (next: Queue, rows: number) => {
      expect(store.save(next, 0)).toBe(rows);
      same(next, new QueueStore(db).load().queue);
      q = next;
    };
    step(moveEntry(q, q.entries[40]!.id, 3), 2); // one out, one in
    step(playNext(q, [item('a'), item('b')]).queue, 2);
    step(removeEntry(q, q.entries[10]!.id).queue, 1);
    const shuffled = setShuffle(q, true, random);
    expect(store.save(shuffled, 0)).toBeGreaterThan(60);
    same(shuffled, new QueueStore(db).load().queue);
    expect(store.save(setShuffle(shuffled, false, random), 0)).toBeGreaterThan(60);
    same(setShuffle(shuffled, false, random), new QueueStore(db).load().queue);
    expect(written(db, () => store.savePlace(q, 5000))).toBe(1);
    expect(written(db, () => store.savePlace(q, 5000))).toBe(0);
    store.save({ ...q, entries: [], index: 0 }, 0);
    expect(rawValue(db, 'select count(*) from queue_items')).toBe(0);
  });

  it('a damaged place starts at the first item', () => {
    const store = new QueueStore(db);
    store.save(createQueue(items(3), { startIndex: 2 }, random).queue, 9000);
    rawRun(db, 'delete from queue_items where position > 2100');
    const r = new QueueStore(db).load();
    expect([currentEntry(r.queue)!.item.key, r.queue.index, r.positionMs]).toEqual(['library:0', 0, 0]);
  });
});
