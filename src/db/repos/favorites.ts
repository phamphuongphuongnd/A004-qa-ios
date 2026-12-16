/** Favorites (S-20): a snapshot of the item, newest first. */
import type { MediaItem, MediaKind } from '@/media/types';

import { mapperOf, rawAll, rawRows, rawRun, rawValue } from '../raw';
import { favorites } from '../schema';
import type { AppDb, FavoriteRow } from '../types';

const mapFavorite = mapperOf(favorites);

export function listFavorites(db: AppDb, kind?: MediaKind): FavoriteRow[] {
  return rawAll(db, `select * from favorites${kind ? ' where kind = ?' : ''} order by added_at desc, rowid desc`, kind ? [kind] : [], mapFavorite);
}

/** For the ♥ on cards: one query per list, not one per card. */
export function favoriteKeys(db: AppDb): Set<string> {
  return new Set(rawRows<{ item_key: string }>(db, 'select item_key from favorites').map((r) => r.item_key));
}

export const isFavorite = (db: AppDb, itemKey: string) => rawValue(db, 'select 1 from favorites where item_key = ?', [itemKey]) !== undefined;

/** Several at once (multi-select "♡"); those already there keep their place. */
export function addFavorites(db: AppDb, items: readonly MediaItem[], now: number): void {
  rawRun(
    db,
    `insert or ignore into favorites (item_key, kind, item, added_at)
     select json_extract(value, '$.key'), json_extract(value, '$.kind'), value, ? from json_each(?) order by key desc`,
    [now, JSON.stringify(items)],
  );
}

export function removeFavorite(db: AppDb, itemKey: string): void {
  rawRun(db, 'delete from favorites where item_key = ?', [itemKey]);
}

/** Returns the new state. */
export function toggleFavorite(db: AppDb, item: MediaItem, now: number): boolean {
  if (isFavorite(db, item.key)) {
    removeFavorite(db, item.key);
    return false;
  }
  addFavorites(db, [item], now);
  return true;
}
