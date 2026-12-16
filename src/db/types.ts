import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import type * as schema from './schema';

/**
 * Both drivers are synchronous: expo-sqlite on the phone, better-sqlite3 in Jest. Repositories take this type so the
 * same code runs in both.
 */
export type AppDb = BaseSQLiteDatabase<'sync', unknown, typeof schema>;
/** A database or an open transaction (`db.transaction((tx) => …)`). */
export type DbOrTx = AppDb | Parameters<Parameters<AppDb['transaction']>[0]>[0];

export type DeviceRow = typeof schema.devices.$inferSelect;
export type FavoriteRow = typeof schema.favorites.$inferSelect;
export type RecentRow = typeof schema.recents.$inferSelect;
export type PlaylistRow = typeof schema.playlists.$inferSelect;
export type PlaylistItemRow = typeof schema.playlistItems.$inferSelect;
export type NetworkFolderRow = typeof schema.networkFolders.$inferSelect;
