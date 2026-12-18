/** Which items are called lost, and above all which are not. */
import type { MediaItem } from '@/media/types';
import { SourceError } from '@/net/sourceError';

import { findLost, type Lost, type LostDeps } from '../lost';
import { playable, recentLines } from '../saved';

jest.mock('@/db', () => ({ db: {}, getNetworkFolder: () => null }));
jest.mock('@/sources/files', () => ({ itemStillOpens: jest.fn(), itemStillKnown: jest.fn() }));
jest.mock('@/sources/library', () => ({ libraryAccess: jest.fn() }));
jest.mock('@/sources/mediaServer', () => ({ mediaServers: {} }));
jest.mock('@/sources/smb', () => ({ smb: {} }));
jest.mock('@/state', () => ({ cast: () => ({}) }));
jest.mock('@/features/library/actions', () => ({}));
jest.mock('@/features/library/viewing', () => ({}));

const phone = (name: string, more: Partial<MediaItem> = {}): MediaItem => ({ key: `library:${name}`, kind: 'photo', source: 'library', uri: `content://media/external/images/${name}`, name, ...more });
const smbItem = (path: string, id = 'nas'): MediaItem => ({ key: `smb:${id}/${path}`, kind: 'video', source: 'smb', sourceId: id, uri: `smb://${id}/${path}`, name: path });
const served = (name: string, id = 'udn'): MediaItem => ({ key: `server:${id}/${name}`, kind: 'video', source: 'mediaServer', sourceId: id, uri: `http://10.0.0.9/${name}`, name });

/** A phone with everything there; a test takes away. */
const world = (more: Partial<LostDeps> = {}) => {
  const deps = {
    access: jest.fn(async () => 'all' as const),
    opens: jest.fn(async () => 'yes' as const),
    known: jest.fn(async () => 'unknown' as const),
    folder: (id: string) => ({ id, name: 'NAS', host: '10.0.0.9', share: 'media', path: 'Films', userName: null }),
    smb: { list: jest.fn(async () => ({ folders: [], items: [] as MediaItem[] })) },
    servers: { open: jest.fn(async () => ({ refresh: async (i: MediaItem) => i })) },
    ...more,
  } as unknown as LostDeps;
  return deps;
};
async function look(items: MediaItem[], deps: LostDeps, signal = new AbortController().signal) {
  const found: Record<string, Lost | null> = {};
  await findLost(items, signal, (key, l) => void (found[key] = l), deps);
  return found;
}

it('phone: gone only when the file is not there; unreadable for another reason is not "File not found"', async () => {
  const opens = jest.fn(async (i: MediaItem) => (i.name === 'a' ? 'gone' : i.name === 'b' ? 'unreachable' : 'yes'));
  expect(await look([phone('a'), phone('b'), phone('c'), phone('a')], world({ opens } as never))).toEqual({ 'library:a': 'gone', 'library:b': null, 'library:c': null });
  expect(opens).toHaveBeenCalledTimes(3);
});
it.each(['some', 'ask', 'blocked'])('library access "%s": says nothing, so that "Remove" cannot empty the list', async (access) => {
  const opens = jest.fn(async () => 'gone' as const);
  expect(await look([phone('a')], world({ access: async () => access, opens } as never))).toEqual({});
  expect(opens).not.toHaveBeenCalled();
});
it('music has its own permission', async () => {
  const deps = world({ access: async (k: string) => (k === 'audio' ? 'blocked' : 'all'), opens: async () => 'gone' } as never);
  expect(await look([phone('song', { kind: 'audio' }), phone('film', { kind: 'video' })], deps)).toEqual({ 'library:film': 'gone' });
});
it('never opens what would be downloaded (iPhone photos, Google Drive): only asks whether it is known', async () => {
  const opens = jest.fn(async () => 'yes' as const);
  const known = jest.fn(async (i: MediaItem) => (i.name === 'deleted' ? 'gone' : i.name === 'there' ? 'yes' : 'unknown'));
  const far = [phone('deleted', { uri: 'ph://A' }), phone('there', { uri: 'ph://B' }), phone('drive', { source: 'files', uri: 'content://com.google.android.apps.docs.storage/document/1' })];
  const near = phone('near', { source: 'files', uri: 'content://com.android.externalstorage.documents/document/1' });
  expect(await look([...far, near], world({ opens, known } as never))).toEqual({ 'library:deleted': 'gone', 'library:there': null, 'library:drive': null, 'library:near': null });
  expect(opens.mock.calls).toEqual([[near]]);
});

it('network folder: one listing per folder; a missing file is gone', async () => {
  const list = jest.fn(async (_: object, path: string) => {
    if (path === 'Films/Old') throw new SourceError('notFound');
    return { folders: [], items: [smbItem('Films/a.mkv')] };
  });
  expect(await look([smbItem('Films/a.mkv'), smbItem('Films/b.mkv'), smbItem('Films/Old/c.mkv')], world({ smb: { list } } as never))).toEqual({
    'smb:nas/Films/a.mkv': null, 'smb:nas/Films/b.mkv': 'gone', 'smb:nas/Films/Old/c.mkv': 'gone',
  });
  expect(list.mock.calls.map(([folder, path]) => [(folder as { path: string }).path, path])).toEqual([['', 'Films'], ['', 'Films/Old']]);
});
it('a NAS that is off: offline, asked once; the other one still answers', async () => {
  const list = jest.fn(async (f: { id: string }) => {
    if (f.id === 'nas') throw new SourceError('unreachable');
    return { folders: [], items: [smbItem('x/a', 'two')] };
  });
  expect(await look([smbItem('x/a'), smbItem('y/b'), smbItem('x/a', 'two')], world({ smb: { list } } as never))).toEqual({ 'smb:nas/x/a': 'offline', 'smb:nas/y/b': 'offline', 'smb:two/x/a': null });
  expect(list).toHaveBeenCalledTimes(2);
});
it('a network folder that was removed from the app: gone', async () => {
  expect(await look([smbItem('a')], world({ folder: () => null }))).toEqual({ 'smb:nas/a': 'gone' });
});
it('media server: off, file gone, and one that stops answering half-way', async () => {
  const off = world({ servers: { open: async () => Promise.reject(new SourceError('unreachable')) } } as never);
  expect(await look([served('a'), served('b')], off)).toEqual({ 'server:udn/a': 'offline', 'server:udn/b': 'offline' });
  const some = world({ servers: { open: async () => ({ refresh: async (i: MediaItem) => (i.name === 'a' ? i : null) }) } } as never);
  expect(await look([served('a'), served('b')], some)).toEqual({ 'server:udn/a': null, 'server:udn/b': 'gone' });
  const refresh = jest.fn(async () => Promise.reject(new SourceError('unreachable')));
  const many = Array.from({ length: 50 }, (_, i) => served(`n${i}`));
  expect(new Set(Object.values(await look(many, world({ servers: { open: async () => ({ refresh }) } } as never))))).toEqual(new Set(['offline']));
  expect(refresh.mock.calls.length).toBeLessThanOrEqual(4);
});
it('the screen was left: nothing more is told or opened', async () => {
  const stop = new AbortController();
  const opens = jest.fn(async () => {
    stop.abort();
    return 'gone' as const;
  });
  expect(await look(Array.from({ length: 40 }, (_, i) => phone(`${i}`)), world({ opens } as never), stop.signal)).toEqual({});
  expect(opens.mock.calls.length).toBeLessThanOrEqual(4);
});

it('lost items are left out of casting; a list with nothing else is cast as it is', () => {
  const [a, b] = [phone('a'), phone('b')];
  expect(playable([a, b], new Map([[a.key, 'gone']]))).toEqual([b]);
  expect(playable([a], new Map([[a.key, 'offline']]))).toEqual([a]);
});

it('Recent: days, then "TV · time"; without a TV name only the time', () => {
  const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
  const row = (name: string, playedAt: number, deviceName: string | null) => ({ itemKey: name, kind: 'photo' as const, item: phone(name), playedAt, deviceName });
  const lines = recentLines([row('a', at(17, 21, 41), 'Living Room TV'), row('b', at(17, 0, 5), null), row('c', at(16, 18, 5), 'Bedroom Samsung'), row('d', at(12, 19, 45), 'Kitchen TV')], at(17, 22, 0));
  expect(lines.map((l) => (l.type === 'day' ? l.title : l.sub))).toEqual(['Today', 'Living Room TV · 9:41 PM', '12:05 AM', 'Yesterday', 'Bedroom Samsung · 6:05 PM', 'Dec 12, 2026', 'Kitchen TV · 7:45 PM']);
  expect(lines.flatMap((l) => (l.type === 'item' ? [l.at] : []))).toEqual([0, 1, 2, 3]);
  expect(recentLines([], 0)).toEqual([]);
});
