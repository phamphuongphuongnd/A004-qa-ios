import type { AppDb } from '../types';

/** One transaction; the repositories' raw SQL runs inside it (same connection). Don't nest: the phone's driver throws. */
export function inTx<T>(db: AppDb, fn: (tx: AppDb) => T): T {
  return db.transaction((tx) => fn(tx as unknown as AppDb));
}

/**
 * Big writes (thousands of rows): expo-sqlite sends one change event per row, ~2 s of JS thread for 15,000 rows on the
 * A13 (A010). `src/db/index.ts` plugs `suspendLiveUpdates` + `markTablesChanged` in here, so the screens get one event.
 * Without a hook (Jest) the write simply runs.
 */
export interface BulkHook {
  suspend(): () => void;
  changed(tables: readonly string[]): void;
}
let hook: BulkHook | null = null;
export function setBulkHook(h: BulkHook | null): void {
  hook = h;
}
const BULK_ROWS = 200;
export function bulk<T>(rows: number, tables: readonly string[], write: () => T): T {
  if (!hook || rows < BULK_ROWS) return write();
  const resume = hook.suspend();
  try {
    return write();
  } finally {
    hook.changed(tables);
    resume();
  }
}

/** Trimmed, inner spaces kept. Same text typed on two keyboards (é as one or two code points) compares equal. */
export const cleanName = (name: string) => name.normalize('NFC').trim();
export const nameKeyOf = (name: string) => cleanName(name).toLowerCase();
/** Characters as people count them (an emoji is one). */
export const charCount = (s: string) => [...s].length;
