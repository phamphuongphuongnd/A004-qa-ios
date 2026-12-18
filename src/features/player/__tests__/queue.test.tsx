/** S-13 with the real controller: what is listed, playing, moving (menu and finger), removing, saving, clearing. */
import { act } from 'react';

import { db, listPlaylistItems, listPlaylists } from '@/db';
import { lastList } from '@/features/library/testing/flashList';
import { checkRules, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '@/features/library/testing/screen';
import type { MediaItem } from '@/media/types';
import { createQueue, type Queue } from '@/queue/queue';
import { cast } from '@/state';
import { byId, byLabel, draw, realViewsAround, tap, type Node } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';

import { aside, placeInQueue, slotAt, upcoming } from '../queue/order';
import { QueueScreen } from '../queue/QueueScreen';

const mockDismissTo = jest.fn();
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: jest.fn(), canGoBack: () => true, back: jest.fn(), dismissTo: (to: string) => mockDismissTo(to) } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/queue' };
});
// An iPhone tells later that a sheet is gone; Android at once.
jest.mock('@/ui/platform', () => ({ IS_IOS: false, IS_ANDROID: true }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/db', () => (jest.requireActual('@/features/library/testing/db') as typeof import('@/features/library/testing/db')).testDbModule());
jest.mock('@/sources/library', () => ({}));
jest.mock('@/sources/files', () => ({}));
jest.mock('@/media/probe', () => ({ probeMedia: async () => null }));
jest.mock('@shopify/flash-list', () => jest.requireActual('@/features/library/testing/flashList'));
// The gesture itself is a matter for the phone: here its callbacks are called by hand.
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual('react-native') as typeof import('react-native');
  const { createElement } = jest.requireActual('react') as typeof import('react');
  return { usePanGesture: (config: object) => config, GestureDetector: ({ gesture, children }: { gesture: object; children: React.ReactNode }) => createElement(View, { gesture } as object, children), GestureHandlerRootView: View };
});

const item = (name: string, kind: MediaItem['kind'] = 'video', more: Partial<MediaItem> = {}): MediaItem => ({ key: name, kind, source: 'library', uri: `content://${name}`, name, durationMs: 135_000, ...more });
const NAMES = ['Family film', 'Beach day', 'Birthday cake', 'First steps', 'School play'];
const queueOf = (names: string[], index = 0, more: Partial<Queue> = {}): Queue => ({ ...createQueue(names.map((n) => item(n)), {}, () => 0.5).queue, index, ...more });
const order = () => cast().getSnapshot().queue.entries.map((e) => e.item.name);
const listed = (all: Node[]) => all.filter((n) => /^grip-\d+$/.test(n.props.testID ?? '')).map((n) => String(n.props.accessibilityLabel).replace('More for ', ''));
const fire = (n: Node | undefined, what: string, e: object = {}) => act(async () => n!.props.gesture[what](e));
/** The gesture around the grip of a row, and the one around the row. */
const gripOf = (all: Node[], i: number) => all.find((n) => n.props.gesture && n.children?.some((c) => typeof c !== 'string' && c.props.testID === `grip-${i}`));
const rowsOf = (all: Node[]) => all.filter((n) => n.props.gesture?.activeOffsetX);

beforeAll(() => void startController());
beforeEach(async () => {
  jest.restoreAllMocks();
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  mockDismissTo.mockClear();
  hideToast();
  quickSheets();
  await noTv();
  await setCast({ phase: 'connected', tv: TV, status: 'paused', queue: queueOf(NAMES) });
});

describe('order', () => {
  it('lists what comes next; with Repeat All the earlier ones come round', () => {
    expect(upcoming(queueOf(NAMES, 2)).map((e) => e.item.name)).toEqual(['First steps', 'School play']);
    expect(upcoming(queueOf(NAMES, 2, { repeat: 'all' })).map((e) => e.item.name)).toEqual(['First steps', 'School play', 'Family film', 'Beach day']);
    expect(upcoming(queueOf([]))).toEqual([]);
  });
  it.each([0, 2, 4])('every move in the list is the same move in the queue (current %s)', async (index) => {
    for (const repeat of ['off', 'all'] as const) {
      const n = upcoming(queueOf(NAMES, index, { repeat })).length;
      for (let from = 0; from < n; from++) {
        for (let to = 0; to < n; to++) {
          const q = queueOf(NAMES, index, { repeat });
          await setCast({ queue: q });
          const before = upcoming(q).map((e) => e.id);
          const id = before[from]!;
          cast().moveInQueue(id, placeInQueue(q, id, to));
          const want = before.filter((x) => x !== id);
          want.splice(to, 0, id);
          const now = cast().getSnapshot().queue;
          expect([from, to, upcoming(now).map((e) => e.id)]).toEqual([from, to, want]);
          expect(now.entries[now.index]!.item.name).toBe(NAMES[index]);
        }
      }
    }
  });
  it('slots and the rows that make room', () => {
    expect([slotAt(-20, 64, 4), slotAt(31, 64, 4), slotAt(33, 64, 4), slotAt(900, 64, 4)]).toEqual([0, 0, 1, 3]);
    expect([0, 1, 2, 3].map((i) => aside(i, 1, 3))).toEqual([0, 0, -1, -1]);
    expect([0, 1, 2, 3].map((i) => aside(i, 2, 0))).toEqual([1, 1, 0, 0]);
  });
});

it('now playing on top, then what comes next', async () => {
  await setCast({ status: 'playing' });
  await act(async () => (cast() as unknown as { setProgress(a: number, b: number, c: boolean): void }).setProgress(60_000, 135_000, false));
  const all = (await draw(<QueueScreen />)).all();
  expect(words(all)).toEqual(expect.arrayContaining(['Queue', '5 items', 'Now playing', 'Family film', 'Playing · 1:00 of 2:15', 'Next', 'Beach day', '2:15']));
  expect(listed(all)).toEqual(NAMES.slice(1));
});

it('a tap plays it', async () => {
  const play = jest.spyOn(cast(), 'playEntry').mockReturnValue('started');
  const all = (await draw(<QueueScreen />)).all();
  await tap(byLabel(all, 'Birthday cake, 2:15'));
  expect(play).toHaveBeenCalledWith(cast().getSnapshot().queue.entries[2]!.id);
});

it('the menu of a row: up, down, remove; without the ones that go nowhere', async () => {
  const d = await draw(<QueueScreen />);
  await tap(byId(d.all(), 'grip-0'));
  expect(byLabel(d.all(), 'Move up')).toBeUndefined();
  await tap(byLabel(d.all(), 'Move down'));
  expect(order()).toEqual(['Family film', 'Birthday cake', 'Beach day', 'First steps', 'School play']);
  await tap(byId(d.all(), 'grip-3'));
  expect(byLabel(d.all(), 'Move down')).toBeUndefined();
  await tap(byLabel(d.all(), 'Move up'));
  expect(order()).toEqual(['Family film', 'Birthday cake', 'Beach day', 'School play', 'First steps']);
});

it('carried by the finger: it floats, the others make room, and it stays where it is let go', async () => {
  const d = await draw(<QueueScreen />);
  const size = (id: string, height: number) => act(async () => byId(d.all(), id)?.props.onLayout?.({ nativeEvent: { layout: { height, width: 360, x: 0, y: 0 } } }));
  const box = d.all().find((n) => n.props.onLayout && n.children?.some((c) => typeof c !== 'string' && c.props.testID === 'queue'))!;
  await act(async () => box.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  await size('queue', 600);
  const around = (all = d.all()) => realViewsAround(all, gripOf(all, 0));
  const before = around();
  await fire(gripOf(d.all(), 0), 'onActivate');
  expect(byId(d.all(), 'carried')).toBeTruthy();
  expect(around()).toEqual(before);
  expect(lastList.props?.maintainVisibleContentPosition?.disabled).toBe(true);
  await fire(gripOf(d.all(), 0), 'onUpdate', { translationY: 130 });
  await fire(gripOf(d.all(), 0), 'onFinalize');
  expect(byId(d.all(), 'carried')).toBeUndefined();
  expect(order()).toEqual(['Family film', 'Birthday cake', 'First steps', 'Beach day', 'School play']);
});

it('Q2-03: a row lifted near the bottom of a long list does not run away down before the finger goes there', async () => {
  // Only the edge scrolling runs on an interval: its time is counted here, not waited for (a busy machine made it flaky).
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'Date', 'performance'] });
  try {
    const names = Array.from({ length: 31 }, (_, i) => `Clip ${i}`);
    await setCast({ queue: queueOf(names) });
    const d = await draw(<QueueScreen />);
    const box = d.all().find((n) => n.props.onLayout && n.children?.some((c) => typeof c !== 'string' && c.props.testID === 'queue'))!;
    await act(async () => box.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
    // Scrolled so that row 20 (Clip 21) lies at the bottom edge, where carrying it further would scroll the list.
    const scrolled = () => act(async () => lastList.props!.onScroll!({ nativeEvent: { contentOffset: { y: 20 * 64 - 600 + 64 + 8 } } } as never));
    const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
    await scrolled();
    await fire(gripOf(d.all(), 20), 'onActivate');
    // The finger rests a moment (adb: a slow drag), then goes up two rows.
    await wait(300);
    await fire(gripOf(d.all(), 20), 'onUpdate', { translationY: -128 });
    await fire(gripOf(d.all(), 20), 'onFinalize');
    expect(order().indexOf('Clip 21')).toBe(19);
    // Toward the edge it still scrolls: held there 0.3 s (~170 dp), it goes further down than the finger alone takes it.
    await scrolled();
    await fire(gripOf(d.all(), 20), 'onActivate');
    await fire(gripOf(d.all(), 20), 'onUpdate', { translationY: 40 });
    await wait(300);
    await fire(gripOf(d.all(), 20), 'onFinalize');
    expect(order().indexOf('Clip 20')).toBeGreaterThanOrEqual(23);
  } finally {
    jest.useRealTimers();
  }
});

it('a swipe shows "Remove"; "Undo" brings it back to its place', async () => {
  const d = await draw(<QueueScreen />);
  const label = 'Remove Birthday cake';
  const hidden = () => d.all().find((n) => n.props.accessibilityElementsHidden !== undefined && n.children?.some((c) => typeof c !== 'string' && c.props.accessibilityLabel === label))!.props.accessibilityElementsHidden;
  expect(hidden()).toBe(true);
  await fire(rowsOf(d.all())[1], 'onDeactivate', { translationX: -80 });
  expect(hidden()).toBe(false);
  await tap(byLabel(d.all(), label));
  expect(order()).toEqual(['Family film', 'Beach day', 'First steps', 'School play']);
  expect(toasts.get()?.message).toBe('Removed');
  await act(async () => toasts.get()!.action!.onPress());
  expect(order()).toEqual(NAMES);
});

it('"Save as playlist" keeps the whole queue, in its order', async () => {
  const d = await draw(<QueueScreen />);
  await tap(byId(d.all(), 'more'));
  await tap(byLabel(d.all(), 'Save as playlist'));
  const field = () => d.all().find((n) => n.type === 'TextInput')!;
  await tap(byLabel(d.all(), 'Save'));
  expect(words(d.all())).toContain('Enter a name.');
  await act(async () => field().props.onChangeText('Sunday dinner'));
  await tap(byLabel(d.all(), 'Save'));
  expect(toasts.get()?.message).toBe('Saved as “Sunday dinner”.');
  const [list] = listPlaylists(db);
  expect([list!.name, list!.count]).toEqual(['Sunday dinner', 5]);
  expect(listPlaylistItems(db, list!.id).map((i) => i.item.name)).toEqual(NAMES);
});

it('"Clear" asks first, then the screen is empty', async () => {
  const d = await draw(<QueueScreen />);
  await tap(byId(d.all(), 'more'));
  await tap(byLabel(d.all(), 'Clear'));
  expect(words(d.all())).toEqual(expect.arrayContaining(['Clear the queue?', 'Casting will stop. Your files aren’t deleted.']));
  expect(order()).toHaveLength(5);
  await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Clear').at(-1));
  await settle();
  expect(words(d.all())).toContain('Nothing in the queue');
  expect(byId(d.all(), 'more')).toBeUndefined();
  await tap(byLabel(d.all(), 'Browse library'));
  expect(mockDismissTo).toHaveBeenCalledWith('/');
});

it.each(WINDOWS)('rules at $width × $height, text × $fontScale', async (w) => {
  mockWindow = { ...w, scale: 2 };
  checkRules((await draw(<QueueScreen />, w)).all());
});

it('5,000 items: opening the screen and moving one is quick', async () => {
  await setCast({ queue: queueOf(Array.from({ length: 5000 }, (_, i) => `Photo ${i}`), 2500, { repeat: 'all' }) });
  const t = performance.now();
  const d = await draw(<QueueScreen />);
  await tap(byId(d.all(), 'grip-3'));
  await tap(byLabel(d.all(), 'Move up'));
  expect(listed(d.all()).slice(0, 5)).toEqual(['Photo 2501', 'Photo 2502', 'Photo 2504', 'Photo 2503', 'Photo 2505']);
  // Far above what it takes (~150 ms), far below a slip to n².
  expect(performance.now() - t).toBeLessThan(5000);
}, 20_000);
