import type { TableName } from './schema';

/** Every table of the app (checked after migrating). */
export const REQUIRED_TABLES = [
  'devices',
  'format_memory',
  'favorites',
  'recents',
  'playlists',
  'playlist_items',
  'resume_positions',
  'rotations',
  'network_folders',
  'queue_items',
  'settings',
] as const satisfies readonly TableName[];

/**
 * After migrating, the app's own tables must exist. A wrong migration bundle (2026-11-27, A008: a shared Metro cache
 * shipped another app's SQL) "succeeds" with the wrong schema; failing here shows the database error screen instead of
 * crashing on the first query.
 */
export function assertSchema(conn: { getAllSync<T>(source: string): T[] }): void {
  const rows = conn.getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  const have = new Set(rows.map((r) => r.name));
  const missing = REQUIRED_TABLES.filter((t) => !have.has(t));
  if (missing.length > 0) throw new Error(`Database schema is missing tables: ${missing.join(', ')}`);
}
