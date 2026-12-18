/** S-21 with the real database and controller: what is listed, played, moved, removed, renamed, deleted, lost. */
import { act } from 'react';

import { addToPlaylist, createPlaylist, db, deletePlaylist, getPlaylist, listPlaylistItems, listPlaylists, setSettings } from '@/db';
import { lastList } from '@/features/library/testing/flashList';
import { checkRules, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '@/features/library/testing/screen';
import { viewingNow } from '@/features/library/viewing';
import type { MediaItem } from '@/media/types';
import { SourceError } from '@/net/sourceError';
import { cast } from '@/state';
import { byId, byLabel, draw, flat, realViewsAround, tap, type Node } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';

import { PlaylistScreen } from '../PlaylistScreen';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockOpens = jest.fn();
const mockServer = jest.fn();
const mockTick = jest.fn();
let mockId = '';
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.setTimeout(30_000);
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true, back: () => mockBack(), dismissTo: (to: string) => mockDismissTo(to) } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/playlist/x', useLocalSearchParams: () => ({ id: mockId }) };
});
jest.mock('expo-haptics', () => ({ AndroidHaptics: { Long_Press: 'long' }, ImpactFeedbackStyle: {}, performAndroidHapticsAsync: async (w: string) => mockTick(w) }));
jest.mock('@/ui/platform', () => ({ IS_IOS: false, IS_ANDROID: true }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/db', () => {
  const module_ = (jest.requireActual('@/features/library/testing/db') as typeof import('@/features/library/testing/db')).testDbModule() as Record<string, unknown>;
  const { markTablesChanged } = jest.requireActual('@/db/useLive') as typeof import('@/db/useLive');
  // Not among the names that the shared fake tells about.
  for (const name of ['movePlaylistItem', 'restorePlaylistItem']) {
    const f = module_[name] as (...a: unknown[]) => unknown;
    module_[name] = (...a: unknown[]) => {
      const r = f(...a);
      markTablesChanged(['playlists', 'playlist_items']);
      return r;
    };
  }
  return module_;
});
jest.mock('@/sources/library', () => ({ libraryAccess: async () => 'all' }));
jest.mock('@/sources/files', () => ({ itemStillOpens: (i: MediaItem) => mockOpens(i), itemStillKnown: async () => 'unknown' }));
jest.mock('@/sources/mediaServer', () => ({ mediaServers: { open: () => mockServer() } }));
jest.mock('@/sources/smb', () => ({ smb: {} }));
jest.mock('@/media/probe', () => ({ probeMedia: async () => null }));
jest.mock('@shopify/flash-list', () => jest.requireActual('@/features/library/testing/flashList'));
// The gesture itself is a matter for the phone: here its callbacks are called by hand.
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual('react-native') as typeof import('react-native');
  const { createElement } = jest.requireActual('react') as typeof import('react');
  return { usePanGesture: (config: object) => config, useCompetingGestures: (swipe: object, carry: object) => ({ swipe, carry }), GestureDetector: ({ gesture, children }: { gesture: object; children: React.ReactNode }) => createElement(View, { gesture } as object, children), GestureHandlerRootView: View };
});

const item = (name: string, kind: MediaItem['kind'] = 'video', more: Partial<MediaItem> = {}): MediaItem => ({ key: name, kind, source: 'library', uri: `content://media/${name}`, thumbUri: `content://thumb/${name}`, name, ...more });
const BEACH = item('Beach day.mp4', 'video', { durationMs: 48_000 });
const CAKE = item('Birthday cake.mov', 'video', { durationMs: 135_000 });
const STEPS = item('First steps.mp4', 'video', { durationMs: 60_000 });
const RIVER = item('Slow River', 'audio', { durationMs: 247_000, artist: 'The Pines' });
const FILM = item('Family film 2025.mkv', 'video', { source: 'mediaServer', sourceId: 'udn', uri: 'http://10.0.0.9/f.mkv', durationMs: 2_400_000 });
const ALL = [BEACH, CAKE, STEPS, RIVER, FILM];

const make = (items: MediaItem[] = ALL, name = 'Sunday dinner') => {
  const made = createPlaylist(db, name, items, 1);
  if (!made.ok) throw new Error(made.error);
  mockId = made.id;
};
const show = async (w: (typeof WINDOWS)[number] = { width: 360, height: 780, fontScale: 1 }) => {
  mockWindow = { ...w, scale: 3 };
  return draw(<PlaylistScreen />, { ...w, theme: w.fontScale === 2 ? 'dark' : 'light' });
};
const order = () => listPlaylistItems(db, mockId).map((e) => e.item.name);
const NAMES = ALL.map((i) => i.name);
/** Longer than the pause in which answers about lost files are collected, and than the one in which changes of the database are. */
const looked = () => settle(320);
/** On the whole row number `i`. */
const fire = (all: Node[], i: number, which: 'swipe' | 'carry', what: string, e: object = {}) => act(async () => all.filter((n) => n.props.gesture)[i]!.props.gesture[which][what](e));
const someLost = () => {
  mockOpens.mockImplementation(async (i: MediaItem) => (i.key === STEPS.key ? 'gone' : 'yes'));
  mockServer.mockRejectedValue(new SourceError('unreachable'));
};

beforeAll(() => void startController());
beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  mockOpens.mockResolvedValue('yes');
  mockServer.mockResolvedValue({ refresh: async (i: MediaItem) => i });
  hideToast();
  quickSheets();
  await noTv();
  await act(async () => listPlaylists(db).forEach((p) => deletePlaylist(db, p.id)));
});

it.each(WINDOWS)('rules at $width × $height, text × $fontScale: full, with lost files, empty', async (w) => {
  someLost();
  make();
  let d = await show(w);
  await looked();
  expect(words(d.all())).toEqual(expect.arrayContaining(['Sunday dinner', '5 items · 48 min', 'Cast all', 'Shuffle', '1 file can’t be found', 'File not found', 'Server offline', 'The Pines · 4:07']));
  checkRules(d.all());
  await d.unmount();
  make([], 'Empty');
  d = await show(w);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Empty', '0 items', 'Nothing here yet']));
  checkRules(d.all());
  await tap(byLabel(d.all(), 'Browse library'));
  expect(mockDismissTo).toHaveBeenCalledWith('/');
  await d.unmount();
});

it('nothing is lost: no strip, no line in the menu', async () => {
  make();
  const d = await show();
  await looked();
  expect(words(d.all()).join()).not.toMatch(/can’t be found|not found|offline/);
  await tap(byId(d.all(), 'more'));
  expect(byLabel(d.all(), 'Remove missing items')).toBeUndefined();
  await d.unmount();
});

it('a tap casts from that row on, without the lost ones; a lost one only says why', async () => {
  someLost();
  make();
  const casting = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false } as never);
  await setCast({ phase: 'connected', tv: TV });
  const d = await show();
  await looked();
  await tap(byLabel(d.all(), 'Slow River, The Pines · 4:07'));
  await settle();
  expect(casting).toHaveBeenLastCalledWith([BEACH, CAKE, RIVER], { startIndex: 2 });
  await tap(byLabel(d.all(), 'First steps.mp4, File not found'));
  await settle();
  expect([casting.mock.calls.length, toasts.get()?.message]).toEqual([1, 'File not found']);
  await tap(byLabel(d.all(), 'Family film 2025.mkv, Server offline'));
  await settle();
  expect(toasts.get()?.message).toBe('Server offline');
  await tap(byLabel(d.all(), 'Cast all'));
  await settle();
  expect(casting.mock.calls.at(-1)![0]).toEqual([BEACH, CAKE, RIVER]);
  await d.unmount();
});

it('the same file twice: the second one is opened, moved and removed, not the first', async () => {
  make([BEACH, CAKE]);
  addToPlaylist(db, mockId, [BEACH], 2);
  const d = await show();
  await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Beach day.mp4, 0:48')[1]);
  await settle();
  expect([viewingNow()?.items.length, viewingNow()?.index]).toEqual([3, 2]);
  await tap(byId(d.all(), 'more-2'));
  await tap(byLabel(d.all(), 'Move up'));
  await settle(30);
  expect(order()).toEqual(['Beach day.mp4', 'Beach day.mp4', 'Birthday cake.mov']);
  await tap(byId(d.all(), 'more-0'));
  await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Remove').at(-1));
  await settle(30);
  expect(order()).toEqual(['Beach day.mp4', 'Birthday cake.mov']);
  await d.unmount();
});

it('the menu of a row leaves out the moves that go nowhere', async () => {
  make();
  const d = await show();
  await tap(byId(d.all(), 'more-0'));
  expect([!!byLabel(d.all(), 'Move up'), !!byLabel(d.all(), 'Move down'), !!byLabel(d.all(), 'Details')]).toEqual([false, true, true]);
  await tap(byLabel(d.all(), 'Move down'));
  await settle(30);
  expect(order().slice(0, 2)).toEqual(['Birthday cake.mov', 'Beach day.mp4']);
  await tap(byId(d.all(), 'more-4'));
  expect(byLabel(d.all(), 'Move down')).toBeUndefined();
  await d.unmount();
});

it('held, it comes loose with a tick and is carried to another place; let go where it was, nothing is written', async () => {
  make();
  const d = await show();
  const box = d.all().find((n) => n.props.onLayout && n.children?.some((c) => typeof c !== 'string' && c.props.testID === 'entries'))!;
  await act(async () => box.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  const around = (all = d.all()) => realViewsAround(all, all.find((n) => n.props.gesture));
  const before = around();
  await fire(d.all(), 0, 'carry', 'onActivate');
  expect(byId(d.all(), 'carried')).toBeTruthy();
  expect(around()).toEqual(before);
  expect(lastList.props?.maintainVisibleContentPosition?.disabled).toBe(true);
  expect(mockTick.mock.calls).toEqual([['long']]);
  await fire(d.all(), 0, 'carry', 'onUpdate', { translationY: 130 });
  await fire(d.all(), 0, 'carry', 'onFinalize');
  await settle(30);
  expect(byId(d.all(), 'carried')).toBeUndefined();
  expect(order()).toEqual(['Birthday cake.mov', 'First steps.mp4', 'Beach day.mp4', 'Slow River', 'Family film 2025.mkv']);
  const { updatedAt } = getPlaylist(db, mockId)!;
  setSettings(db, { vibrateOnTap: false });
  await fire(d.all(), 1, 'carry', 'onActivate');
  await fire(d.all(), 1, 'carry', 'onFinalize');
  expect(getPlaylist(db, mockId)!.updatedAt).toBe(updatedAt);
  expect(mockTick).toHaveBeenCalledTimes(1);
  setSettings(db, { vibrateOnTap: true });
  await d.unmount();
});

it('carried to the bottom it stays in sight, above the mini-player', async () => {
  make();
  const d = await show();
  const box = d.all().find((n) => n.props.onLayout && n.children?.some((c) => typeof c !== 'string' && c.props.testID === 'entries'))!;
  await act(async () => box.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  await fire(d.all(), 0, 'carry', 'onActivate');
  await fire(d.all(), 0, 'carry', 'onUpdate', { translationY: 5000 });
  const { height, transform } = flat(byId(d.all(), 'carried')!.props.style);
  const bottom = flat(lastList.props!.contentContainerStyle).paddingBottom as number;
  expect(bottom).toBeGreaterThan(0);
  expect(transform[0].translateY + height).toBe(600 - bottom);
  await fire(d.all(), 0, 'carry', 'onFinalize');
  await d.unmount();
});

it('a swipe shows "Remove"; "Undo" brings it back to its place', async () => {
  make();
  const d = await show();
  await fire(d.all(), 1, 'swipe', 'onDeactivate', { translationX: -80 });
  await tap(byLabel(d.all(), 'Remove Birthday cake.mov'));
  await settle(30);
  expect([order().length, words(d.all()).includes('Birthday cake.mov'), toasts.get()?.message]).toEqual([4, false, 'Removed']);
  await act(async () => toasts.get()!.action!.onPress());
  await settle(30);
  expect(order()).toEqual(NAMES);
  expect(words(d.all())).toContain('Birthday cake.mov');
  await d.unmount();
});

it.each(['strip', 'menu'])('"Remove missing items" (%s): only what is gone, not what a server that is off has', async (where) => {
  someLost();
  make();
  const d = await show();
  await looked();
  if (where === 'menu') await tap(byId(d.all(), 'more'));
  await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Remove missing items').at(-1));
  await settle(30);
  expect(order()).toEqual(NAMES.filter((n) => n !== STEPS.name));
  expect(words(d.all()).join()).not.toContain('can’t be found');
  expect(words(d.all())).toContain('Server offline');
  await d.unmount();
});

it('Rename: starts with the name; its own name in other letters will do, that of another will not', async () => {
  make([], 'Kids');
  make();
  const d = await show();
  await tap(byId(d.all(), 'more'));
  await tap(byLabel(d.all(), 'Rename'));
  const field = () => d.all().find((n) => n.type === 'TextInput')!;
  expect([field().props.value, field().props.maxLength]).toEqual(['Sunday dinner', 60]);
  await act(async () => field().props.onChangeText('KIDS'));
  await tap(byLabel(d.all(), 'Save'));
  expect(words(d.all())).toContain('You already have a playlist with this name.');
  await act(async () => field().props.onChangeText('SUNDAY dinner'));
  await tap(byLabel(d.all(), 'Save'));
  await settle(30);
  expect(getPlaylist(db, mockId)!.name).toBe('SUNDAY dinner');
  expect(words(d.all())).toContain('SUNDAY dinner');
  await d.unmount();
});

it('"Delete playlist" asks first, then goes back', async () => {
  make();
  const d = await show();
  await tap(byId(d.all(), 'more'));
  await tap(byLabel(d.all(), 'Delete playlist'));
  expect(words(d.all())).toEqual(expect.arrayContaining(['Delete “Sunday dinner”?', 'Only the playlist is deleted. Your files stay where they are.']));
  await tap(byLabel(d.all(), 'Cancel'));
  expect([listPlaylists(db).length, mockBack.mock.calls.length]).toEqual([1, 0]);
  await tap(byId(d.all(), 'more'));
  await tap(byLabel(d.all(), 'Delete playlist'));
  await tap(byLabel(d.all(), 'Delete'));
  await settle(30);
  expect([listPlaylists(db).length, mockBack.mock.calls.length]).toEqual([0, 1]);
  checkRules(d.all());
  await d.unmount();
});

it('5,000 items: opening, looking for lost ones and moving one is quick', async () => {
  make(Array.from({ length: 5000 }, (_, i) => item(`Photo ${i}`, 'photo')));
  const start = performance.now();
  const d = await show();
  await looked();
  await tap(byId(d.all(), 'more-3'));
  await tap(byLabel(d.all(), 'Move up'));
  await settle(30);
  expect(order().slice(0, 5)).toEqual(['Photo 0', 'Photo 1', 'Photo 3', 'Photo 2', 'Photo 4']);
  expect(performance.now() - start).toBeLessThan(6000);
  await d.unmount();
});
