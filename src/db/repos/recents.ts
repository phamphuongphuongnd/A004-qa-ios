/** Recently cast (§3.10): the newest 100, no duplicates. When to write: src/state (photo on the TV, 5 s of playback). */
import type { MediaItem } from '@/media/types';

import { mapperOf, rawAll, rawInsertRow, rawRun } from '../raw';
import { recents } from '../schema';
import type { AppDb, RecentRow } from '../types';
import { inTx } from './common';

export const RECENTS_LIMIT = 100;
const mapRecent = mapperOf(recents);

/** Newest first (S-20 groups them by day of `playedAt`). */
export function listRecents(db: AppDb): RecentRow[] {
  return rawAll(db, 'select * from recents order by played_at desc, rowid desc', [], mapRecent);
}

/**
 * Moves the item to the top. A clock set back would leave the old rows "newer" and the new one would be the first to be
 * trimmed: dates ahead of `now` are pulled back to it, and the row id (insertion order) breaks the tie.
 */
export function addRecent(db: AppDb, item: MediaItem, deviceName: string | null, now: number): void {
  inTx(db, (tx) => {
    rawRun(tx, 'update recents set played_at = ? where played_at > ?', [now, now]);
    rawRun(tx, 'delete from recents where item_key = ?', [item.key]);
    rawInsertRow(tx, recents, { itemKey: item.key, kind: item.kind, item, playedAt: now, deviceName });
    rawRun(tx, 'delete from recents where rowid in (select rowid from recents order by played_at desc, rowid desc limit -1 offset ?)', [RECENTS_LIMIT]);
  });
}

export function removeRecent(db: AppDb, itemKey: string): void {
  rawRun(db, 'delete from recents where item_key = ?', [itemKey]);
}

export function clearRecents(db: AppDb): void {
  rawRun(db, 'delete from recents');
}
