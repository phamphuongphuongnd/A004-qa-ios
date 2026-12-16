/**
 * Prepared-statement cache for the expo-sqlite database handed to Drizzle.
 *
 * Drizzle's expo-sqlite session calls `prepareSync(sql)` for EVERY query and never finalizes the statement. expo-sqlite
 * keeps each prepared statement in its connection's list until the database closes (a statement released by JS is only
 * flagged), so every query of the session leaked one native `sqlite3_stmt` — and a `.get()` left its statement mid-step
 * (an open read). Here one statement per SQL text is reused: the native prepare cost is paid once, the count stays
 * bounded, and a single-row read is reset as soon as its row is taken. Reuse is safe because Drizzle reads every
 * result to the end (or takes its first row) before running anything else; expo-sqlite throws if a superseded result
 * were read. Never use Drizzle's `.prepare()` with this client: an evicted statement is finalized.
 */

/** The slice of expo-sqlite's SQLiteExecuteSyncResult Drizzle uses. */
export interface ExecResult {
  changes: number;
  lastInsertRowId: number;
  getAllSync(): unknown[];
  getFirstSync(): unknown;
  resetSync(): void;
}

export interface Statement {
  executeSync(...params: unknown[]): ExecResult;
  executeForRawResultSync(...params: unknown[]): ExecResult;
  finalizeSync(): void;
}

export interface PreparingClient<S extends Statement = Statement> {
  prepareSync(source: string): S;
}

/** Most distinct SQL texts kept; beyond it the least recently used statement is finalized. */
export const STATEMENT_CACHE_SIZE = 400;

/**
 * Single-row reads: reset the statement once the row is taken, so it doesn't hold a read open. (expo-sqlite's result
 * properties are read-only: a new object with the members Drizzle uses.)
 */
function resettingFirst(res: ExecResult): ExecResult {
  return {
    changes: res.changes,
    lastInsertRowId: res.lastInsertRowId,
    getAllSync: () => res.getAllSync(),
    getFirstSync() {
      try {
        return res.getFirstSync();
      } finally {
        res.resetSync();
      }
    },
    resetSync: () => res.resetSync(),
  };
}

/**
 * A client for `drizzle(…)` whose `prepareSync` returns a shared, reused statement per SQL text. `size()` and
 * `clear()` are for tests and for closing the database.
 */
export function cachingClient<C extends PreparingClient>(client: C, max = STATEMENT_CACHE_SIZE) {
  const statements = new Map<string, Statement>();
  const wrap = (s: Statement): Statement => ({
    executeSync: (...p) => resettingFirst(s.executeSync(...p)),
    executeForRawResultSync: (...p) => resettingFirst(s.executeForRawResultSync(...p)),
    // Drizzle never finalizes; the cache owns the statement.
    finalizeSync: () => {},
  });
  const wrapped = new Map<string, Statement>();

  function prepareSync(source: string): Statement {
    const hit = wrapped.get(source);
    if (hit) {
      // Most recently used last (Map keeps insertion order).
      wrapped.delete(source);
      wrapped.set(source, hit);
      return hit;
    }
    const raw = client.prepareSync(source);
    statements.set(source, raw);
    const w = wrap(raw);
    wrapped.set(source, w);
    if (wrapped.size > max) {
      const oldest = wrapped.keys().next().value as string;
      wrapped.delete(oldest);
      const s = statements.get(oldest);
      statements.delete(oldest);
      try {
        s?.finalizeSync();
      } catch {
        // Already finalized (database closed) — nothing left to free.
      }
    }
    return w;
  }

  return {
    prepareSync,
    /** Marks this client for src/db/raw.ts (which then never keeps a statement of its own). */
    cachesStatements: true as const,
    /** The wrapped client itself — raw.ts runs its async API (restore / backup dump off the JS thread). */
    inner: client,
    size: () => wrapped.size,
    clear() {
      for (const s of statements.values()) {
        try {
          s.finalizeSync();
        } catch {
          // Already finalized.
        }
      }
      statements.clear();
      wrapped.clear();
    },
  };
}
