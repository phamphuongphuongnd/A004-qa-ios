import { migrate } from 'drizzle-orm/expo-sqlite/migrator';

import migrations from '../../drizzle/migrations';
import { expoDb, sqlite } from './client';
import { assertSchema } from './requiredTables';

let running: Promise<void> | null = null;

/**
 * Runs the bundled migrations once per JS runtime. Awaited by the root layout before any screen reads the database.
 * Retried on the next call after a failure.
 */
export function ensureMigrated(): Promise<void> {
  running ??= migrate(expoDb, migrations)
    .then(() => assertSchema(sqlite))
    .catch((e: unknown) => {
      running = null;
      throw e;
    });
  return running;
}
