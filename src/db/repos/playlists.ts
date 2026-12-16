/**
 * Playlists (§3.10, S-20, S-21). Up to 5,000 items: lists travel as one JSON text (one value over the native bridge
 * instead of thousands), moving one item writes one row.
 */
import type { MediaItem } from '@/media/types';

import { newId } from '../ids';
import { rawGet, rawRows, rawRun, rawValue } from '../raw';
import type { AppDb } from '../types';
import { fitOf, type Fit } from '@/queue/queue';
import { bulk, charCount, cleanName, inTx, nameKeyOf } from './common';

export const PLAYLIST_NAME_MAX = 60;
export const PLAYLIST_LIMIT = 5000;
const STEP = 1024;

export interface PlaylistSummary {
  id: string;
  name: string;
  count: number;
  createdAt: number;
  updatedAt: number;
  /** First 4 items, for the cover. */
  cover: MediaItem[];
}
export interface PlaylistEntry {
  id: string;
  item: MediaItem;
}

/** S-20: "Enter a name." · too long · "You already have a playlist with this name." */
export type PlaylistNameError = 'empty' | 'tooLong' | 'taken';
export type PlaylistResult<T> = ({ ok: true } & T) | { ok: false; error: PlaylistNameError };

export function checkPlaylistName(db: AppDb, name: string, exceptId?: string): PlaylistNameError | null {
  const clean = cleanName(name);
  if (!clean) return 'empty';
  if (charCount(clean) > PLAYLIST_NAME_MAX) return 'tooLong';
  return rawValue(db, 'select 1 from playlists where name_key = ? and id <> ?', [nameKeyOf(clean), exceptId ?? '']) === undefined ? null : 'taken';
}

interface SummaryRow extends Record<string, unknown> {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
  n: number;
  cover: string;
}
const SUMMARY = `select p.id, p.name, p.created_at, p.updated_at,
  (select count(*) from playlist_items i where i.playlist_id = p.id) as n,
  (select json_group_array(json(c.item) order by c.sort) from (select item, sort from playlist_items where playlist_id = p.id order by sort limit 4) c) as cover
  from playlists p`;
const toSummary = (r: Record<string, unknown>): PlaylistSummary => {
  const s = r as SummaryRow;
  return { id: s.id, name: s.name, count: Number(s.n), createdAt: s.created_at, updatedAt: s.updated_at, cover: JSON.parse(s.cover) as MediaItem[] };
};

/** Last changed first. */
export function listPlaylists(db: AppDb): PlaylistSummary[] {
  return rawRows(db, `${SUMMARY} order by p.updated_at desc, p.name_key`).map(toSummary);
}
export function getPlaylist(db: AppDb, id: string): PlaylistSummary | null {
  return rawGet(db, `${SUMMARY} where p.id = ?`, [id], toSummary);
}

/** In order. Total duration for the header: sum `item.durationMs` of these rows. */
export function listPlaylistItems(db: AppDb, playlistId: string): PlaylistEntry[] {
  const json = rawValue<string>(
    db,
    "select json_group_array(json_object('id', id, 'item', json(item)) order by sort) from playlist_items where playlist_id = ?",
    [playlistId],
  );
  return JSON.parse(json ?? '[]') as PlaylistEntry[];
}

const countOf = (db: AppDb, id: string) => Number(rawValue<number>(db, 'select count(*) from playlist_items where playlist_id = ?', [id]) ?? 0);
const touch = (db: AppDb, id: string, now: number) => rawRun(db, 'update playlists set updated_at = ? where id = ?', [now, id]);

function append(db: AppDb, playlistId: string, items: readonly MediaItem[]): number {
  const room = Math.max(0, PLAYLIST_LIMIT - countOf(db, playlistId));
  const add = items.length > room ? items.slice(0, room) : items;
  if (!add.length) return 0;
  const last = Number(rawValue<number>(db, 'select max(sort) from playlist_items where playlist_id = ?', [playlistId]) ?? 0);
  rawRun(
    db,
    `insert into playlist_items (id, playlist_id, sort, item_key, kind, item)
     select lower(hex(randomblob(16))), ?, ? + (key + 1) * ${STEP}.0, json_extract(value, '$.key'), json_extract(value, '$.kind'), value from json_each(?)`,
    [playlistId, last, JSON.stringify(add)],
  );
  return add.length;
}

/** "+ New playlist" and "Save as playlist". Beyond 5,000 the rest is left out (`dropped`). */
export function createPlaylist(db: AppDb, name: string, items: readonly MediaItem[], now: number): PlaylistResult<{ id: string; added: number; dropped: number; fit: Fit }> {
  return bulk(items.length, ['playlists', 'playlist_items'], () =>
    inTx(db, (tx) => {
      const error = checkPlaylistName(tx, name);
      if (error) return { ok: false, error };
      const id = newId();
      rawRun(tx, 'insert into playlists (id, name, name_key, created_at, updated_at) values (?, ?, ?, ?, ?)', [id, cleanName(name), nameKeyOf(name), now, now]);
      const added = append(tx, id, items);
      return { ok: true, id, added, dropped: items.length - added, fit: fitOf(added, items.length - added) };
    }),
  );
}

export function renamePlaylist(db: AppDb, id: string, name: string, now: number): PlaylistResult<object> {
  return inTx(db, (tx) => {
    const error = checkPlaylistName(tx, name, id);
    if (error) return { ok: false, error };
    rawRun(tx, 'update playlists set name = ?, name_key = ?, updated_at = ? where id = ?', [cleanName(name), nameKeyOf(name), now, id]);
    return { ok: true };
  });
}

export function deletePlaylist(db: AppDb, id: string): void {
  bulk(countOf(db, id), ['playlists', 'playlist_items'], () => rawRun(db, 'delete from playlists where id = ?', [id]));
}

/** "Add to playlist". The same file may be in a playlist twice. */
export function addToPlaylist(db: AppDb, playlistId: string, items: readonly MediaItem[], now: number): { added: number; dropped: number; fit: Fit } {
  return bulk(items.length, ['playlists', 'playlist_items'], () =>
    inTx(db, (tx) => {
      const added = append(tx, playlistId, items);
      if (added) touch(tx, playlistId, now);
      return { added, dropped: items.length - added, fit: fitOf(added, items.length - added) };
    }),
  );
}

/** Removed row, to hand to `restorePlaylistItem` ("Undo"). */
export interface RemovedPlaylistItem {
  id: string;
  playlistId: string;
  sort: number;
  item: MediaItem;
}
export function removePlaylistItem(db: AppDb, entryId: string, now: number): RemovedPlaylistItem | null {
  return inTx(db, (tx) => {
    const row = rawGet(tx, 'select id, playlist_id, sort, item from playlist_items where id = ?', [entryId], (r) => ({
      id: r.id as string,
      playlistId: r.playlist_id as string,
      sort: r.sort as number,
      item: JSON.parse(r.item as string) as MediaItem,
    }));
    if (!row) return null;
    rawRun(tx, 'delete from playlist_items where id = ?', [entryId]);
    touch(tx, row.playlistId, now);
    return row;
  });
}
/** Back to its old place. false = the playlist is gone or full again. */
export function restorePlaylistItem(db: AppDb, r: RemovedPlaylistItem, now: number): boolean {
  return inTx(db, (tx) => {
    if (rawValue(tx, 'select 1 from playlists where id = ?', [r.playlistId]) === undefined || countOf(tx, r.playlistId) >= PLAYLIST_LIMIT) return false;
    rawRun(tx, 'insert or ignore into playlist_items (id, playlist_id, sort, item_key, kind, item) values (?, ?, ?, ?, ?, ?)', [
      r.id, r.playlistId, r.sort, r.item.key, r.item.kind, JSON.stringify(r.item),
    ]);
    touch(tx, r.playlistId, now);
    return true;
  });
}

/**
 * Drag, "Move up", "Move down": puts the entry at `toIndex` of the new order. Writes that one row (its sort becomes the
 * middle of its new neighbours); only after ~50 moves into the same gap are the numbers spread again.
 */
export function movePlaylistItem(db: AppDb, playlistId: string, entryId: string, toIndex: number, now: number): void {
  inTx(db, (tx) => {
    const others = countOf(tx, playlistId) - 1;
    if (others < 1 || rawValue(tx, 'select 1 from playlist_items where id = ? and playlist_id = ?', [entryId, playlistId]) === undefined) return;
    const to = Math.max(0, Math.min(others, Math.trunc(toIndex)));
    const around = () =>
      rawRows<{ sort: number }>(tx, 'select sort from playlist_items where playlist_id = ? and id <> ? order by sort limit 2 offset ?', [playlistId, entryId, Math.max(0, to - 1)]).map((r) => r.sort);
    const middle = () => {
      const near = around();
      if (to === 0) return near[0]! - STEP;
      if (near.length < 2) return near[0]! + STEP;
      const mid = (near[0]! + near[1]!) / 2;
      return mid > near[0]! && mid < near[1]! ? mid : null;
    };
    let sort = middle();
    if (sort === null) {
      rawRun(
        tx,
        `update playlist_items set sort = r.n * ${STEP}.0 from (select id, row_number() over (order by sort) as n from playlist_items where playlist_id = ?) r where playlist_items.id = r.id`,
        [playlistId],
      );
      sort = middle()!;
    }
    rawRun(tx, 'update playlist_items set sort = ? where id = ?', [sort, entryId]);
    touch(tx, playlistId, now);
  });
}

/** "Remove missing items": the caller checked the files; nothing is ever removed without this button. Returns how many. */
export function removeMissingItems(db: AppDb, playlistId: string, missingKeys: readonly string[], now: number): number {
  if (!missingKeys.length) return 0;
  return bulk(missingKeys.length, ['playlists', 'playlist_items'], () =>
    inTx(db, (tx) => {
      const before = countOf(tx, playlistId);
      rawRun(tx, 'delete from playlist_items where playlist_id = ? and item_key in (select value from json_each(?))', [playlistId, JSON.stringify(missingKeys)]);
      const removed = before - countOf(tx, playlistId);
      if (removed) touch(tx, playlistId, now);
      return removed;
    }),
  );
}
