import { drizzle } from 'drizzle-orm/expo-sqlite';
import { openDatabaseSync } from 'expo-sqlite';

import * as schema from './schema';
import { cachingClient } from './stmtCache';
import type { AppDb } from './types';

export const DB_NAME = 'tvbeam.db';

// enableChangeListener: every write fires an event that `useLive` turns into a refresh of the screens reading it.
const sqlite = openDatabaseSync(DB_NAME, { enableChangeListener: true });
sqlite.execSync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// One reused native statement per SQL text: Drizzle alone prepares a new one per query and never frees it (stmtCache.ts).
const statements = cachingClient(sqlite);
export const expoDb = drizzle(statements as unknown as typeof sqlite, { schema });
/** The app's database. Repositories take it first: `listJobs(db, …)`. */
export const db = expoDb as unknown as AppDb;
export { sqlite };
