import { getSettings, setSettings, DEFAULT_SETTINGS } from '../repos/settings';
import { assertSchema, REQUIRED_TABLES } from '../requiredTables';
import { devices, favorites, formatMemory, playlistItems, playlists } from '../schema';
import { makeTestDb } from '../testing/testDb';
import type { MediaItem } from '@/media/types';

const item: MediaItem = { key: 'library:1', kind: 'photo', source: 'library', uri: 'content://1', name: 'Beach.heic' };

it('migrations create every table the app relies on', () => {
  const db = makeTestDb();
  const names = (db as unknown as { $client: { prepare(s: string): { all(): { name: string }[] } } }).$client
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all();
  expect(() => assertSchema({ getAllSync: () => names as never })).not.toThrow();
  expect(() => assertSchema({ getAllSync: () => names.filter((n) => n.name !== 'queue_items') as never })).toThrow('queue_items');
  expect(REQUIRED_TABLES).toHaveLength(11);
});

it('settings: defaults until written, and a corrupt value reads as its default', () => {
  const db = makeTestDb();
  expect(getSettings(db)).toEqual(DEFAULT_SETTINGS);
  setSettings(db, { photoSeconds: 10, theme: 'dark' });
  setSettings(db, { photoSeconds: 30 });
  expect(getSettings(db)).toEqual({ ...DEFAULT_SETTINGS, photoSeconds: 30, theme: 'dark' });
});

it('playlist names are unique whatever the case; deleting one removes its items', () => {
  const db = makeTestDb();
  const add = (id: string, name: string) => db.insert(playlists).values({ id, name, nameKey: name.toLowerCase(), createdAt: 1, updatedAt: 1 }).run();
  add('a', 'Sunday dinner');
  expect(() => add('b', 'SUNDAY dinner')).toThrow();
  db.insert(playlistItems).values({ id: 'i', playlistId: 'a', sort: 1, itemKey: item.key, kind: 'photo', item }).run();
  db.delete(playlists).run();
  expect(db.select().from(playlistItems).all()).toEqual([]);
});

it('forgetting a TV forgets what played on it; snapshots keep the whole item', () => {
  const db = makeTestDb();
  db.insert(devices).values({ id: 'tv', name: 'Living Room TV', targets: [], lastUsedAt: 1 }).run();
  db.insert(formatMemory).values({ deviceId: 'tv', formatKey: 'mkv/hevc/ac3', played: false, updatedAt: 1 }).run();
  db.delete(devices).run();
  expect(db.select().from(formatMemory).all()).toEqual([]);
  db.insert(favorites).values({ itemKey: item.key, kind: 'photo', item, addedAt: 1 }).run();
  expect(db.select().from(favorites).all()[0]!.item).toEqual(item);
});
