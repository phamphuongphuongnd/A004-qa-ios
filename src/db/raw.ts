/**
 * Hand-written SQL for the hot paths (lists, the job-close / invoice-rebuild chain, restore), run on the driver itself.
 *
 * Drizzle's query builder costs ~0.3 ms of JS per query on a dev machine — several ms on a Galaxy A13 under Hermes —
 * and even its `sql` template walks every parameter through `is()` (a 3-year restore spent 6 s there, qa/perf). A006
 * measured 475 ms (builder) vs 165 ms (raw) on one list (fact rn-perf-android-measure). Here: SQL text with `?`
 * placeholders, one prepared statement per text and connection (reused), rows keyed by SQL column name on both drivers
 * (expo-sqlite on the phone, better-sqlite3 in Jest), mapped once per table with Drizzle's own column codecs (booleans,
 * JSON) — the same values the builder returns. Works inside a transaction: a Drizzle transaction runs on the same
 * connection.
 */
import { getTableColumns, getTableName } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';

import type { AppDb } from './types';

type Row = Record<string, unknown>;
export type Params = readonly unknown[];

/** Row → the table's `$inferSelect` shape. Columns missing from the SELECT stay absent (lean list queries). */
export type RowMapper<T> = (row: Row) => T;

// ---------------------------------------------------------------- connection

interface Conn {
  all(source: string, params: Params): Row[];
  get(source: string, params: Params): Row | undefined;
  run(source: string, params: Params): void;
}

/** better-sqlite3 (Jest). */
interface BetterClient {
  prepare(source: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown; run(...p: unknown[]): unknown };
}
/** expo-sqlite (phone) — or the statement cache wrapping it (stmtCache.ts). */
interface ExpoClient {
  prepareSync(source: string): {
    executeSync(params: unknown[]): { getAllSync(): unknown[]; getFirstSync(): unknown; resetSync(): void };
  };
}

const conns = new WeakMap<object, Conn>();

function connOf(db: AppDb): Conn {
  // A database and its transactions share one session (and one connection).
  const session = (db as unknown as { session: { client: BetterClient | ExpoClient } }).session;
  let c = conns.get(session);
  if (c) return c;
  const client = session.client;
  if ('prepareSync' in client) {
    // The app's client already reuses statements (and may finalize old ones): ask it every time.
    const stmts = new Map<string, ReturnType<ExpoClient['prepareSync']>>();
    const stmt = (s: string) => {
      if ('cachesStatements' in client) return client.prepareSync(s);
      let st = stmts.get(s);
      if (!st) stmts.set(s, (st = client.prepareSync(s)));
      return st;
    };
    c = {
      all: (s, p) => stmt(s).executeSync([...p]).getAllSync() as Row[],
      get: (s, p) => {
        const res = stmt(s).executeSync([...p]);
        try {
          return (res.getFirstSync() as Row | null) ?? undefined;
        } finally {
          // Don't leave the statement mid-step (an open read) until its next run.
          res.resetSync();
        }
      },
      run: (s, p) => {
        stmt(s).executeSync([...p]);
      },
    };
  } else {
    const stmts = new Map<string, ReturnType<BetterClient['prepare']>>();
    const stmt = (s: string) => {
      let st = stmts.get(s);
      if (!st) stmts.set(s, (st = client.prepare(s)));
      return st;
    };
    // better-sqlite3 binds Buffers, not plain Uint8Arrays (expo-sqlite binds both as BLOB).
    const b = (p: Params) => p.map((v) => (v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v));
    c = {
      all: (s, p) => stmt(s).all(...b(p)) as Row[],
      get: (s, p) => stmt(s).get(...b(p)) as Row | undefined,
      run: (s, p) => {
        stmt(s).run(...b(p));
      },
    };
  }
  conns.set(session, c);
  return c;
}

export function rawAll<T>(db: AppDb, source: string, params: Params, map: RowMapper<T>): T[] {
  return connOf(db).all(source, params).map(map);
}

export function rawGet<T>(db: AppDb, source: string, params: Params, map: RowMapper<T>): T | null {
  const r = connOf(db).get(source, params);
  return r ? map(r) : null;
}

/** First column of the first row (count, sum, exists). */
export function rawValue<T = unknown>(db: AppDb, source: string, params: Params = []): T | undefined {
  const r = connOf(db).get(source, params);
  return r ? (Object.values(r)[0] as T) : undefined;
}

/** Plain rows, no mapping (ids, dates). */
export function rawRows<T extends Row>(db: AppDb, source: string, params: Params = []): T[] {
  return connOf(db).all(source, params) as T[];
}

export function rawRun(db: AppDb, source: string, params: Params = []): void {
  connOf(db).run(source, params);
}

// ---------------------------------------------------------------- async (off the JS thread)

/** expo-sqlite's async API: the statement runs on a background thread, the JS thread stays free (perf2). */
interface AsyncClient {
  runAsync(source: string, params: unknown[]): Promise<unknown>;
  getFirstAsync(source: string, params: unknown[]): Promise<unknown>;
  getAllAsync(source: string, params: unknown[]): Promise<unknown[]>;
}

function asyncOf(db: AppDb): AsyncClient | null {
  const client = (db as unknown as { session: { client: { inner?: unknown } } }).session.client;
  const c = (client.inner ?? client) as Partial<AsyncClient>;
  return typeof c.runAsync === 'function' && typeof c.getFirstAsync === 'function' ? (c as AsyncClient) : null;
}

/**
 * Same connection as the sync calls (so it joins an open transaction), but on expo-sqlite the work runs off the JS
 * thread; better-sqlite3 (Jest) runs it synchronously. A sync query issued meanwhile waits for it (SQLite's mutex) —
 * callers keep screens from querying during long ones (useLive `suspendLiveUpdates`).
 */
export async function rawRunAsync(db: AppDb, source: string, params: Params = []): Promise<void> {
  const a = asyncOf(db);
  if (a) await a.runAsync(source, [...params]);
  else connOf(db).run(source, params);
}

export async function rawGetAsync<T extends Row>(db: AppDb, source: string, params: Params = []): Promise<T | undefined> {
  const a = asyncOf(db);
  if (a) return ((await a.getFirstAsync(source, [...params])) as T | null) ?? undefined;
  return connOf(db).get(source, params) as T | undefined;
}

export async function rawRowsAsync<T extends Row>(db: AppDb, source: string, params: Params = []): Promise<T[]> {
  const a = asyncOf(db);
  if (a) return (await a.getAllAsync(source, [...params])) as T[];
  return connOf(db).all(source, params) as T[];
}

/** `?, ?, ?` for an IN list of `n` values. */
export const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

// ---------------------------------------------------------------- mapping

const mappers = new WeakMap<SQLiteTable, RowMapper<unknown>>();
export const PLAIN = 0;
export const BOOL = 1;
export const JSON_ = 2;
export const OTHER = 3;

/** How `mapperOf` decodes each column: property key, SQL name, PLAIN / BOOL / JSON_ / OTHER. */
export function columnKinds(table: SQLiteTable): { key: string; name: string; kind: number }[] {
  return Object.entries(getTableColumns(table)).map(([key, col]) => {
    const c = col as SQLiteColumn;
    const kind = c.columnType === 'SQLiteBoolean' ? BOOL : c.dataType === 'json' ? JSON_ : c.columnType === 'SQLiteInteger' || c.columnType === 'SQLiteText' ? PLAIN : OTHER;
    return { key, name: c.name, kind };
  });
}

/** Maps a raw row of `table` (SQL column names) to its Drizzle shape (property names, booleans, parsed JSON). */
export function mapperOf<T extends SQLiteTable>(table: T): RowMapper<T['$inferSelect']> {
  let m = mappers.get(table);
  if (!m) {
    // Same decoding as Drizzle's columns: boolean = Number(v) === 1, JSON text = JSON.parse; plain integer / text as is.
    // Flat arrays + a counted loop: ~2× faster than calling each column's mapFromDriverValue (3,000 jobs, qa/perf).
    const columns = getTableColumns(table) as Record<string, SQLiteColumn>;
    const cols = columnKinds(table).map((c) => ({ ...c, decode: (v: unknown) => columns[c.key]!.mapFromDriverValue(v) }));
    const n = cols.length;
    const keys = cols.map((c) => c.key);
    const names = cols.map((c) => c.name);
    const kinds = cols.map((c) => c.kind);
    const decoders = cols.map((c) => c.decode);
    m = (row: Row) => {
      const out: Row = {};
      for (let i = 0; i < n; i++) {
        const v = row[names[i]!];
        if (v === undefined) continue; // not selected
        const k = kinds[i];
        out[keys[i]!] = v === null ? null : k === PLAIN ? v : k === BOOL ? Number(v) === 1 : k === JSON_ ? JSON.parse(v as string) : decoders[i]!(v);
      }
      return out;
    };
    mappers.set(table, m);
  }
  return m as RowMapper<T['$inferSelect']>;
}

interface ColumnInfo {
  name: string;
  encode: (v: unknown) => unknown;
}
const encoders = new WeakMap<SQLiteTable, Map<string, ColumnInfo>>();

function encoderOf(table: SQLiteTable): Map<string, ColumnInfo> {
  let m = encoders.get(table);
  if (!m) {
    m = new Map(
      Object.entries(getTableColumns(table)).map(([key, col]) => {
        const c = col as SQLiteColumn;
        return [key, { name: c.name, encode: (v: unknown) => (v === null || v === undefined ? null : c.mapToDriverValue(v)) }];
      }),
    );
    encoders.set(table, m);
  }
  return m;
}

/** `insert into "t" ("a", "b") values (?, ?)` + driver values (JSON → text, boolean → 0/1) of the defined fields. */
function insertOf(table: SQLiteTable, row: Row): [string, unknown[]] {
  const enc = encoderOf(table);
  const names: string[] = [];
  const values: unknown[] = [];
  for (const k in row) {
    const c = enc.get(k);
    if (!c || row[k] === undefined) continue;
    names.push(`"${c.name}"`);
    values.push(c.encode(row[k]));
  }
  return [`insert into "${getTableName(table)}" (${names.join(', ')}) values (${marks(names.length)})`, values];
}

/**
 * INSERT of the given fields (others take their SQL default) → the new row id. The same set of fields gives the same
 * SQL text, so its prepared statement is reused.
 */
export function rawInsert<T extends SQLiteTable>(db: AppDb, table: T, row: Partial<T['$inferInsert']>): number {
  const [source, values] = insertOf(table, row as Row);
  return Number(connOf(db).get(`${source} returning "id"`, values)!.id);
}

/** INSERT of one row (any primary key). */
export function rawInsertRow<T extends SQLiteTable>(db: AppDb, table: T, row: Partial<T['$inferInsert']>): void {
  const [source, values] = insertOf(table, row as Row);
  connOf(db).run(source, values);
}

/** UPDATE … SET the given fields WHERE id = `id` (undefined fields are left alone). */
export function rawUpdate<T extends SQLiteTable>(db: AppDb, table: T, id: number, patch: Partial<T['$inferInsert']>): void {
  const enc = encoderOf(table);
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const k in patch as Row) {
    const c = enc.get(k);
    const v = (patch as Row)[k];
    if (!c || v === undefined || k === 'id') continue;
    sets.push(`"${c.name}" = ?`);
    values.push(c.encode(v));
  }
  if (!sets.length) return;
  connOf(db).run(`update "${getTableName(table)}" set ${sets.join(', ')} where "id" = ?`, [...values, id]);
}
