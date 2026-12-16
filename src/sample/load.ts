/** Fills the database with product.md §8, or with lists at their limits. Dev builds and tests only (index.ts). */
import { rawRows, rawRun } from '@/db/raw';
import { listDevices, rememberDevice, rememberFormat, saveTestResult } from '@/db/repos/devices';
import { addFavorites } from '@/db/repos/favorites';
import { createPlaylist, deletePlaylist, listPlaylists } from '@/db/repos/playlists';
import { QueueStore } from '@/db/repos/queue';
import { addRecent } from '@/db/repos/recents';
import { saveResume } from '@/db/repos/resume';
import type { AppDb } from '@/db/types';
import { createQueue } from '@/queue/queue';
import { seeded } from '@/queue/testing';

import { SAMPLE_NAS_FILM, SAMPLE_SONGS, SAMPLE_TVS, SAMPLE_VIDEOS, samplePhotos } from './sampleData';

const DAY = 24 * 3600_000;
export const LARGE_COUNT = 5000;
const LARGE_NAMES = ['Everything (5,000)', 'Other 5,000'];

/** Running it twice gives the same data. `now` = the phone's date, so that "Recent" shows today and the days before. */
export function loadSampleData(db: AppDb, now: number): void {
  removeSampleData(db);
  rememberDevice(db, SAMPLE_TVS.office, now - 5 * DAY);
  rememberDevice(db, SAMPLE_TVS.kitchen, now - 3 * DAY);
  const bedroom = rememberDevice(db, SAMPLE_TVS.bedroom, now - DAY);
  saveTestResult(db, bedroom.id, { photo: true, video: true, audio: false, at: now - DAY });
  rememberFormat(db, bedroom.id, 'mov/hevc/aac', false, now - DAY);
  rememberDevice(db, SAMPLE_TVS.living, now);

  const trip = samplePhotos('Summer trip', 148);
  const party = samplePhotos("Grandma's 80th", 24);
  const [beach, cake, camcorder] = SAMPLE_VIDEOS as [(typeof SAMPLE_VIDEOS)[0], (typeof SAMPLE_VIDEOS)[0], (typeof SAMPLE_VIDEOS)[0]];
  createPlaylist(db, 'Trip highlights', [...trip.slice(0, 35), beach], now - 2 * DAY);
  createPlaylist(db, 'Sunday dinner', [...SAMPLE_SONGS, ...party.slice(0, 9)], now - DAY);
  addFavorites(db, [trip[0]!, party[3]!, beach, SAMPLE_SONGS[1]!, SAMPLE_NAS_FILM], now);
  [SAMPLE_SONGS[2]!, camcorder, party[0]!].forEach((i, n) => addRecent(db, i, 'Bedroom Samsung', now - 2 * DAY + n * 60_000));
  [cake, SAMPLE_SONGS[0]!].forEach((i, n) => addRecent(db, i, 'Kitchen TV', now - DAY + n * 60_000));
  [trip[1]!, SAMPLE_NAS_FILM, beach].forEach((i, n) => addRecent(db, i, 'Living Room TV', now - 3600_000 + n * 60_000));
  // "Resume from 12:40" (S-29).
  saveResume(db, SAMPLE_NAS_FILM.key, { positionMs: 760_000, durationMs: SAMPLE_NAS_FILM.durationMs! }, now);
}

/** Queue and playlists at 5,000 items (their limit), 100 recents. Replaces the saved queue: restart the app to see it. */
export function loadLargeData(db: AppDb, now: number): void {
  const photos = samplePhotos('Camera', LARGE_COUNT, now);
  LARGE_NAMES.forEach((name, n) => {
    const old = listPlaylists(db).find((p) => p.name === name);
    if (old) deletePlaylist(db, old.id);
    createPlaylist(db, name, n ? [...photos].reverse() : photos, now);
  });
  for (let i = 0; i < 100; i++) addRecent(db, photos[i * 7]!, 'Living Room TV', now - (100 - i) * 3600_000);
  const store = new QueueStore(db);
  store.load();
  store.save(createQueue(photos, { startIndex: 1234, repeat: 'all' }, seeded(1)).queue, 0);
}

/** Takes away what the two above added; the user's own rows stay. */
export function removeSampleData(db: AppDb): void {
  const ids = new Set(Object.values(SAMPLE_TVS).flat().map((t) => t.id));
  for (const d of listDevices(db)) if (d.targets.length && d.targets.every((t) => ids.has(t.id))) rawRun(db, 'delete from devices where id = ?', [d.id]);
  for (const p of listPlaylists(db)) if (['Trip highlights', 'Sunday dinner', ...LARGE_NAMES].includes(p.name)) deletePlaylist(db, p.id);
  for (const table of ['favorites', 'recents', 'resume_positions']) rawRun(db, `delete from ${table} where item_key like 'sample:%'`);
  const queue = rawRows<{ n: number }>(db, "select count(*) as n from queue_items where json_extract(item, '$.key') like 'sample:%'");
  if (queue[0]!.n) rawRun(db, 'delete from queue_items');
}
