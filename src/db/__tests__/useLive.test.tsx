/**
 * perf2: a screen that isn't focused (another tab, a screen pushed on top) doesn't re-query —
 * on the A13 hidden tabs re-ran 200–400 ms of queries after every write and every minute. It catches up on focus.
 */
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext.js';
import { IsFocusedContext } from 'expo-router/build/react-navigation/core/useIsFocused.js';
import { act, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import { markTablesChanged, suspendLiveUpdates, useLive } from '../useLive';

// The database change listener: added once, removed while updates are suspended (no per-row events), added again.
const mockSubs = { added: 0, removed: 0 };
jest.mock('expo-sqlite', () => ({
  addDatabaseChangeListener: () => {
    mockSubs.added++;
    return { remove: () => mockSubs.removed++ };
  },
}));

function fakeNavigation() {
  let focused = true;
  const listeners: Record<string, Set<() => void>> = { focus: new Set(), blur: new Set() };
  return {
    isFocused: () => focused,
    addListener: (e: string, cb: () => void) => {
      listeners[e]?.add(cb);
      return () => listeners[e]?.delete(cb);
    },
    setFocused(f: boolean) {
      focused = f;
      (f ? listeners.focus : listeners.blur)!.forEach((cb) => cb());
    },
  };
}

type Nav = ReturnType<typeof fakeNavigation>;
/** Like expo-router's NavigationProvider: navigation + the focus value read during render (no isFocused() in render). */
const inScreen = (nav: Nav, el: ReactNode) => (
  <NavigationContext.Provider value={nav as never}>
    <IsFocusedContext.Provider value={nav.isFocused()}>{el}</IsFocusedContext.Provider>
  </NavigationContext.Provider>
);
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));

describe('useLive', () => {
  let reads = 0;
  let rows = 1;
  let seen = 0;
  function Probe({ n }: { n: number }) {
    seen = useLive(() => (reads++, rows), [], ['recents']) + n * 0;
    return null;
  }

  beforeEach(() => {
    reads = 0;
    rows = 1;
  });

  it('a blurred screen keeps its rows when re-rendered and after writes, and re-reads once on focus', async () => {
    const nav = fakeNavigation();
    const root = createRoot();
    await act(async () => root.render(inScreen(nav, <Probe n={0} />)));
    expect(reads).toBe(1);

    nav.setFocused(false);
    rows = 2;
    markTablesChanged(['recents']);
    await settle();
    expect(reads).toBe(1); // only marked stale
    await act(async () => root.render(inScreen(nav, <Probe n={1} />))); // re-render for another reason
    expect(reads).toBe(1);
    expect(seen).toBe(1);

    // Focus: the navigator re-renders the screen with IsFocusedContext = true and fires 'focus' — one re-read.
    await act(async () => {
      nav.setFocused(true);
      root.render(inScreen(nav, <Probe n={1} />));
    });
    expect(reads).toBe(2);
    expect(seen).toBe(2);
    await act(async () => root.unmount());
  });

  it('a focused screen re-reads after a write; suspended updates arrive once resumed', async () => {
    const nav = fakeNavigation();
    const root = createRoot();
    await act(async () => root.render(inScreen(nav, <Probe n={0} />)));
    rows = 3;
    markTablesChanged(['recents']);
    await settle();
    expect(seen).toBe(3);

    expect(mockSubs).toEqual({ added: 1, removed: 0 });
    const resume = suspendLiveUpdates();
    expect(mockSubs).toEqual({ added: 1, removed: 1 });
    rows = 4;
    markTablesChanged(['recents']);
    await settle();
    expect(seen).toBe(3);
    resume();
    resume(); // twice is harmless
    expect(mockSubs).toEqual({ added: 2, removed: 1 });
    await settle();
    expect(seen).toBe(4);
    await act(async () => root.unmount());
  });
});
