import { listDevices, rememberDevice } from '@/db/repos/devices';
import { listFavorites } from '@/db/repos/favorites';
import { createPlaylist, listPlaylistItems, listPlaylists } from '@/db/repos/playlists';
import { QueueStore } from '@/db/repos/queue';
import { listRecents } from '@/db/repos/recents';
import { getResume } from '@/db/repos/resume';
import { makeTestDb } from '@/db/testing/testDb';
import { currentEntry } from '@/queue/queue';

import { loadLargeData, loadSampleData, removeSampleData, SAMPLE_ALBUMS, SAMPLE_NAS_FILM, SAMPLE_NOW, samplePhotos } from '..';

it('§8 sample data: the TVs, playlists and film of product.md; twice = once; removing keeps the user’s own', () => {
  const db = makeTestDb();
  rememberDevice(db, [{ id: 'mine', kind: 'cast', name: 'Mine' }], 1);
  createPlaylist(db, 'Mine', [], 1);
  for (let i = 0; i < 2; i++) loadSampleData(db, SAMPLE_NOW);
  expect(listDevices(db).map((d) => [d.name, d.targets.map((t) => t.kind).join('+')])).toEqual([
    ['Living Room TV', 'cast'], ['Bedroom Samsung', 'dlna'], ['Kitchen TV', 'cast+dlna'], ['Office browser', 'browser'], ['Mine', 'cast'],
  ]);
  expect(listPlaylists(db).map((p) => [p.name, p.count])).toEqual([['Sunday dinner', 12], ['Trip highlights', 36], ['Mine', 0]]);
  expect([listFavorites(db).length, listRecents(db).length]).toEqual([5, 8]);
  expect(listRecents(db)[0]!.item.name).toBe('Beach day.mp4');
  expect(getResume(db, SAMPLE_NAS_FILM.key)!.positionMs).toBe(760_000);
  expect(SAMPLE_ALBUMS.map((a) => samplePhotos(a.name, a.count).length)).toEqual([148, 24, 2316]);

  loadLargeData(db, SAMPLE_NOW);
  loadLargeData(db, SAMPLE_NOW);
  const big = listPlaylists(db).filter((p) => p.count === 5000);
  expect(big).toHaveLength(2);
  expect(listPlaylistItems(db, big[0]!.id)).toHaveLength(5000);
  const { queue } = new QueueStore(db).load();
  expect([queue.entries.length, queue.index, currentEntry(queue)!.item.kind]).toEqual([5000, 1234, 'photo']);

  removeSampleData(db);
  expect(listDevices(db).map((d) => d.name)).toEqual(['Mine']);
  expect(listPlaylists(db).map((p) => p.name)).toEqual(['Mine']);
  expect([listFavorites(db).length, listRecents(db).length, new QueueStore(db).load().queue.entries.length]).toEqual([0, 0, 0]);
});
