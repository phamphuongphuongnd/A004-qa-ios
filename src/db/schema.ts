/**
 * SQLite schema (product.md §7). Times are epoch ms. Lists keep a JSON snapshot of the Media item (src/media/types.ts):
 * a file that disappeared must still show its name ("File not found").
 * A new column or table = a NEW migration file (`npm run db:generate`), never an edit of one already installed on a phone.
 * Passwords and pairing secrets are NOT here: secure storage, keyed by device / folder id.
 */
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { MediaItem, MediaKind } from '@/media/types';
import type { RemoteDevice } from '@/remotes/types';
import type { TargetDevice, TargetKind } from '@/targets/types';

/** "Test my TV": what the user said they saw or heard. null = not tested. */
export interface TestResult {
  photo: boolean | null;
  video: boolean | null;
  audio: boolean | null;
  at: number;
}

/** Remembered device: one row per TV, whatever the ways to reach it (§3.6 groups by name + IP). */
export const devices = sqliteTable(
  'devices',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** Set by "Rename"; shown instead of `name`. */
    customName: text('custom_name'),
    brand: text('brand'),
    model: text('model'),
    ip: text('ip'),
    targets: text('targets', { mode: 'json' }).$type<TargetDevice[]>().notNull(),
    /** "Connect using"; null = Cast first. */
    preferredKind: text('preferred_kind').$type<TargetKind>(),
    remote: text('remote', { mode: 'json' }).$type<RemoteDevice>(),
    remoteMode: text('remote_mode').$type<'buttons' | 'touchpad'>().notNull().default('buttons'),
    betaNoteHidden: integer('beta_note_hidden', { mode: 'boolean' }).notNull().default(false),
    testResult: text('test_result', { mode: 'json' }).$type<TestResult>(),
    lastUsedAt: integer('last_used_at').notNull(),
  },
  (t) => [index('devices_used_idx').on(t.lastUsedAt)],
);

/** What really played on this TV: outranks the format table (§3.4). */
export const formatMemory = sqliteTable(
  'format_memory',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    formatKey: text('format_key').notNull(),
    played: integer('played', { mode: 'boolean' }).notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.formatKey] })],
);

export const favorites = sqliteTable(
  'favorites',
  {
    itemKey: text('item_key').primaryKey(),
    kind: text('kind').$type<MediaKind>().notNull(),
    item: text('item', { mode: 'json' }).$type<MediaItem>().notNull(),
    addedAt: integer('added_at').notNull(),
  },
  (t) => [index('favorites_added_idx').on(t.addedAt)],
);

/** Newest 100, no duplicates (§3.10). */
export const recents = sqliteTable(
  'recents',
  {
    itemKey: text('item_key').primaryKey(),
    kind: text('kind').$type<MediaKind>().notNull(),
    item: text('item', { mode: 'json' }).$type<MediaItem>().notNull(),
    playedAt: integer('played_at').notNull(),
    deviceName: text('device_name'),
  },
  (t) => [index('recents_played_idx').on(t.playedAt)],
);

export const playlists = sqliteTable(
  'playlists',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** Trimmed, lower-cased: names are unique whatever the case. */
    nameKey: text('name_key').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('playlists_name_idx').on(t.nameKey)],
);

export const playlistItems = sqliteTable(
  'playlist_items',
  {
    id: text('id').primaryKey(),
    playlistId: text('playlist_id')
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    /** Fractional: moving one item writes one row. */
    sort: real('sort').notNull(),
    itemKey: text('item_key').notNull(),
    kind: text('kind').$type<MediaKind>().notNull(),
    item: text('item', { mode: 'json' }).$type<MediaItem>().notNull(),
  },
  (t) => [index('playlist_items_list_idx').on(t.playlistId, t.sort)],
);

/** "Resume where you left off" (§3.8b): videos and tracks of 10 min or more. */
export const resumePositions = sqliteTable('resume_positions', {
  itemKey: text('item_key').primaryKey(),
  positionMs: integer('position_ms').notNull(),
  durationMs: integer('duration_ms').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Rotation chosen per file (§3.4): photos, and videos in a web browser. */
export const rotations = sqliteTable('rotations', {
  itemKey: text('item_key').primaryKey(),
  degrees: integer('degrees').$type<90 | 180 | 270>().notNull(),
});

/** SMB shares added in S-09. Password: secure storage `smb.<id>`. */
export const networkFolders = sqliteTable('network_folders', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  host: text('host').notNull(),
  share: text('share').notNull(),
  path: text('path').notNull().default(''),
  /** null = guest. */
  userName: text('user_name'),
  createdAt: integer('created_at').notNull(),
});

/** The queue as it was, so it is still there after the app restarts (position, repeat, shuffle: setting `queue`). */
export const queueItems = sqliteTable('queue_items', {
  position: integer('position').primaryKey(),
  /** Place in the original order, to undo Shuffle. */
  original: integer('original').notNull(),
  item: text('item', { mode: 'json' }).$type<MediaItem>().notNull(),
});

/** Key / JSON value. Missing keys read as their default (src/db/repos/settings.ts). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** SQL table names (= `useLive` table names). */
export type TableName =
  | 'devices'
  | 'format_memory'
  | 'favorites'
  | 'recents'
  | 'playlists'
  | 'playlist_items'
  | 'resume_positions'
  | 'rotations'
  | 'network_folders'
  | 'queue_items'
  | 'settings';
