// expo-router vendors React Navigation; its context is the one the app's navigators provide. Read optionally
// (undefined outside a screen), which the public `useNavigation()` can't do — it throws. (Pattern from A006.)
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext.js';
// Focus during render comes from the context every screen's NavigationProvider sets (what useIsFocused() reads);
// navigation.isFocused() during render warns "can return a stale value" (expo-router 58).
import { IsFocusedContext } from 'expo-router/build/react-navigation/core/useIsFocused.js';
import { addDatabaseChangeListener } from 'expo-sqlite';
import { useContext, useEffect, useReducer, useRef, type DependencyList } from 'react';

import type { TableName } from './schema';

/** SQLite tables a live query can depend on (names as in schema.ts). */
export type LiveTable = TableName;

const versions = new Map<string, number>();
const subs = new Map<string, Set<() => void>>();
let pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;
let suspended = 0;

function flush() {
  timer = null;
  if (suspended) return; // kept in `pending` until resumed
  const changed = pending;
  pending = new Set();
  const notify = new Set<() => void>();
  for (const t of changed) {
    versions.set(t, (versions.get(t) ?? 0) + 1);
    subs.get(t)?.forEach((s) => notify.add(s));
  }
  notify.forEach((s) => s());
}

/**
 * Hold every screen refresh until the returned function is called (then one refresh for all that changed). For a
 * long write run off the JS thread (restore): a screen re-querying meanwhile would wait for it and read half of it.
 */
export function suspendLiveUpdates(): () => void {
  // Also unsubscribe from the database: expo-sqlite then stops sending one event per row written (a restore's
  // ~15,000 events cost ~2 s of JS thread on the A13). The caller announces what it changed when done.
  if (suspended++ === 0) {
    listener?.remove?.();
    listener = null;
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    suspended--;
    if (suspended) return;
    if (started) listen();
    if (pending.size) timer ??= setTimeout(flush, 16);
  };
}

/** Record a change by hand (tests, or writes made on another connection). */
export function markTablesChanged(tables: readonly string[]) {
  tables.forEach((t) => pending.add(t));
  timer ??= setTimeout(flush, 16);
}

let listener: { remove(): void } | null = null;

function listen() {
  // One event per row written on the main connection (client.ts opens it with enableChangeListener).
  // A burst (transaction, sample load, restore) is coalesced into one notification per table.
  listener ??= addDatabaseChangeListener((e) => markTablesChanged([e.tableName]));
}

function start() {
  if (started) return;
  started = true;
  if (!suspended) listen();
}

/** Exported for tests. */
export function subscribe(tables: readonly string[], cb: () => void): () => void {
  for (const t of tables) {
    let set = subs.get(t);
    if (!set) subs.set(t, (set = new Set()));
    set.add(cb);
  }
  return () => tables.forEach((t) => subs.get(t)?.delete(cb));
}

/** Exported for tests. */
export const stampOf = (tables: readonly string[]) => tables.map((t) => versions.get(t) ?? 0).join(',');

function sameDeps(a: DependencyList, b: DependencyList) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/**
 * Synchronous SQLite query that follows the database:
 * `const recents = useLive(() => listRecents(db), [], ['recents'])`.
 * Re-runs only when `deps` change or one of `tables` was written — not on every render. While its screen is not
 * focused (another tab, a screen pushed on top) a write only marks it stale, and a re-render keeps the last value;
 * it refreshes when focused again.
 */
export function useLive<T>(query: () => T, deps: DependencyList, tables: readonly LiveTable[]): T {
  // Opt out of React Compiler: it would memoise `query()` by its closure, so a DB write re-renders with stale rows
  // (fact react-compiler-use-no-memo, A006).
  'use no memo';
  const navigation = useContext(NavigationContext);
  // undefined outside a navigator (and in tests without one): treated as focused.
  const hidden = useContext(IsFocusedContext) === false;
  const [, rerender] = useReducer((x: number) => x + 1, 0);

  const stamp = stampOf(tables);
  // Render-time cache keyed by the tables' versions + the caller's deps (a variable-length useMemo).
  const cache = useRef<{ deps: DependencyList; stamp: string; value: T } | null>(null);
  // perf2: a screen that is not focused re-rendered for another reason (navigation, a context, the clock) keeps its
  // last rows instead of re-querying — a hidden tab re-ran 200–400 ms of queries after every write on the A13. It
  // re-reads when focused again (focus listener below).
  const skipped = useRef(false);
  /* eslint-disable react-hooks/refs */
  let c = cache.current;
  const fresh = !!c && c.stamp === stamp && sameDeps(c.deps, deps);
  if (!c || (!fresh && !hidden)) {
    c = { deps, stamp, value: query() };
    cache.current = c;
    skipped.current = false;
  } else if (!fresh) skipped.current = true;
  const value = c.value;
  /* eslint-enable react-hooks/refs */

  // The tables' versions the shown value was read at.
  const rendered = useRef(stamp);
  useEffect(() => {
    rendered.current = cache.current?.stamp ?? stamp;
  });

  const key = tables.join(',');
  useEffect(() => {
    start();
    const list = key.split(',');
    let stale = false;
    const onChange = () => {
      if (navigation && !navigation.isFocused()) {
        stale = true;
        return;
      }
      rerender();
    };
    const off = subscribe(list, onChange);
    const offFocus = navigation?.addListener('focus', () => {
      if (stale || skipped.current || rendered.current !== stampOf(list)) {
        stale = false;
        rerender();
      }
    });
    // A write may have landed between render and subscribing.
    if (rendered.current !== stampOf(list)) onChange();
    return () => {
      off();
      offFocus?.();
    };
  }, [key, navigation]);

  return value; // eslint-disable-line react-hooks/refs -- the cached query result, see above
}

/** Re-renders when any of `tables` changes; returns a value that changes with them (e.g. a recompute key). */
export function useTablesVersion(tables: readonly LiveTable[]): string {
  'use no memo';
  return useLive(() => stampOf(tables), [], tables);
}
