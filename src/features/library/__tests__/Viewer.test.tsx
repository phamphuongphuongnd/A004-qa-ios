/** S-19 as it is drawn, with a fake player. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import type { MediaItem } from '@/media/types';
import { cast } from '@/state';
import { byLabel, draw, tap, type Node } from '@/ui/testing';
import { hideToast } from '@/ui/toasts';

import { makePhone } from '../testing/phone';
import { checkRules, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '../testing/screen';
import { Viewer } from '../Viewer';
import { extendViewing, viewingNow, viewOnPhone } from '../viewing';
import { FIT, fitted, within, zoomAt } from '../zoom';

const mockPhone = makePhone();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockFocused = true;
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
const mockBack = jest.fn();
const mockReplace = jest.fn();
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), replace: (to: unknown) => mockReplace(to), canGoBack: () => true, back: () => mockBack() } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useLocalSearchParams: () => mockParams, useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => mockFocused, usePathname: () => '/', useNavigation: () => ({ setOptions: () => {} }), usePreventRemove: () => {} };
});
jest.mock('@/db', () => (jest.requireActual('../testing/db') as typeof import('../testing/db')).testDbModule());
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/sources/library', () => new Proxy({}, { get: (_, key) => (key === '__esModule' ? true : mockPhone.library[key as keyof typeof mockPhone.library]) }));
let mockOpens = 'yes';
jest.mock('@/sources/files', () => ({ openFromFiles: async () => ({ items: [], refused: 0, onlyNow: [] }), itemStillOpens: async () => mockOpens }));
let mockProfile: object = { container: 'mp3', audio: [{ codec: 'mp3' }], subtitles: [] };
jest.mock('@/media/probe', () => ({ probeMedia: async () => mockProfile }));
jest.mock('@/sources/native', () => ({ isIos: false }));
const mockPlayers: FakePlayer[] = [];
interface FakePlayer {
  playing: boolean; status: string; duration: number; currentTime: number; released: boolean; on: Record<string, ((e: object) => void)[]>;
  play(): void; pause(): void; emit(name: string, e: object): void; addListener(name: string, l: (e: object) => void): { remove(): void };
}
jest.mock('expo-video', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } = jest.requireActual('react-native') as typeof import('react-native');
  const make = (): FakePlayer => {
    const p: FakePlayer = {
      playing: false, status: 'loading', duration: 0, currentTime: 0, released: false, on: {},
      play: () => ((p.playing = true), p.emit('playingChange', { isPlaying: true })),
      pause: () => ((p.playing = false), p.emit('playingChange', { isPlaying: false })),
      emit: (name, e) => p.on[name]?.forEach((l) => l(e)),
      addListener: (name, l) => ((p.on[name] ??= []).push(l), { remove: () => (p.on[name] = p.on[name]!.filter((x) => x !== l)) }),
    };
    mockPlayers.push(p);
    return p;
  };
  // As expo-video: the player (and its media session) is released when the component that made it goes.
  const useVideoPlayer = (_: string, setup: (p: FakePlayer) => void) => {
    const p = React.useState(() => { const made = make(); setup(made); return made; })[0];
    React.useEffect(() => () => void (p.released = true), [p]);
    return p;
  };
  return { useVideoPlayer, VideoView: View };
});
let mockSource: (item: MediaItem) => Promise<{ uri: string; release(): void }>;
const mockReleased = jest.fn();
jest.mock('../phoneSource', () => ({ phoneSource: (i: MediaItem) => mockSource(i) }));
jest.mock('@shopify/flash-list', () => jest.requireActual('../testing/flashList'));

beforeAll(() => void startController());
let castSpy: jest.SpyInstance;
beforeEach(async () => {
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  mockOpens = 'yes';
  mockFocused = true;
  mockPlayers.length = 0;
  for (const m of [mockPush, mockBack, mockReplace, mockReleased]) m.mockClear();
  mockSource = async (i) => ({ uri: i.uri, release: mockReleased });
  hideToast();
  quickSheets();
  await noTv();
  castSpy = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false });
});
afterEach(() => castSpy.mockRestore());

const photos = Array.from({ length: 5000 }, (_, i) => mockPhone.item('photo', i));
const film = mockPhone.item('video', 0);
const song = mockPhone.item('audio', 0);
const open = async (items: readonly MediaItem[], index = 0) => {
  viewOnPhone(items, index);
  const d = await draw(<GestureHandlerRootView><Viewer /></GestureHandlerRootView>, { width: mockWindow.width, height: mockWindow.height });
  await settle(20);
  return d;
};
const images = (all: Node[]) => all.filter((n) => n.type === 'ViewManagerAdapter_ExpoImage');

describe('photos', () => {
  it('in a list of 5,000 only the one on screen and its neighbours are read', async () => {
    const asked: string[] = [];
    mockSource = async (i) => (asked.push(i.key), { uri: i.uri, release: mockReleased });
    const d = await open(photos, 2500);
    expect(asked.sort()).toEqual(['p2499', 'p2500', 'p2501'].filter((k) => asked.includes(k)));
    expect(asked).toContain('p2500');
    expect(images(d.all()).length).toBeGreaterThan(0);
    await d.unmount();
    expect(mockReleased).toHaveBeenCalledTimes(asked.length);
  });
  it('a swipe shows the next one; ♡ belongs to it; "Cast" starts from it', async () => {
    const d = await open(photos);
    const pager = d.all().find((n) => n.props.pagingEnabled)!;
    await act(async () => pager.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 360 * 3 } } }));
    expect(viewingNow()?.index).toBe(3);
    await tap(byLabel(d.all(), 'Favorite'));
    await settle(30);
    expect(byLabel(d.all(), 'Remove favorite')).toBeTruthy();
    await tap(byLabel(d.all(), 'Cast'));
    expect(castSpy.mock.calls[0]).toEqual([photos, { startIndex: 3 }]);
    expect(mockReplace).toHaveBeenCalledWith('/player');
    await d.unmount();
  });
  it('without a TV it waits for one here; with one its name is on the button', async () => {
    castSpy.mockReturnValue({ result: 'needsTv', truncated: false });
    const d = await open(photos.slice(0, 2));
    await tap(byLabel(d.all(), 'Cast'));
    expect(mockReplace).not.toHaveBeenCalled();
    await setCast({ phase: 'connected', tv: TV });
    expect(byLabel(d.all(), 'Cast to Living Room TV')).toBeTruthy();
    await d.unmount();
  });
  it('the menu has no "View on phone" here', async () => {
    const d = await open(photos.slice(0, 2));
    await tap(byLabel(d.all(), 'More for IMG_0.jpg'));
    await settle(30);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Play next', 'Details']));
    expect(words(d.all())).not.toContain('View on phone');
    await d.unmount();
  });
  it('the rest of the list arrives while the first is on screen', async () => {
    const d = await open(photos.slice(0, 60), 5);
    await act(async () => extendViewing(viewingNow(), photos));
    expect(viewingNow()).toMatchObject({ index: 5, items: { length: 5000 } });
    await d.unmount();
  });
});

describe('films and songs', () => {
  it('nothing starts by itself; play, pause, at the end from the start again', async () => {
    const d = await open([film]);
    const player = mockPlayers[0]!;
    expect(byLabel(d.all(), 'Loading…')).toBeTruthy();
    await act(async () => ((player.status = 'readyToPlay'), (player.duration = 48), player.emit('statusChange', { status: 'readyToPlay' })));
    expect(player.playing).toBe(false);
    expect(words(d.all())).toEqual(expect.arrayContaining(['0:00', '0:48']));
    await tap(byLabel(d.all(), 'Play'));
    expect(player.playing).toBe(true);
    await act(async () => ((player.currentTime = 12), player.emit('timeUpdate', { currentTime: 12 })));
    expect(words(d.all())).toContain('0:12');
    await tap(byLabel(d.all(), 'Pause'));
    player.currentTime = 48;
    await tap(byLabel(d.all(), 'Play'));
    expect([player.playing, player.currentTime]).toEqual([true, 0]);
    await d.unmount();
  });
  it('another page in front (a TV picked, S-12 over it): the player and its media session go; back here it goes on at its place', async () => {
    const d = await open([film]);
    const first = mockPlayers[0]!;
    await act(async () => ((first.status = 'readyToPlay'), first.emit('statusChange', { status: 'readyToPlay' })));
    await tap(byLabel(d.all(), 'Play'));
    await act(async () => ((first.currentTime = 25), first.emit('timeUpdate', { currentTime: 25 })));
    mockFocused = false;
    await d.update(<GestureHandlerRootView><Viewer /></GestureHandlerRootView>);
    expect([first.released, mockPlayers.length]).toEqual([true, 1]);
    mockFocused = true;
    await d.update(<GestureHandlerRootView><Viewer /></GestureHandlerRootView>);
    expect([mockPlayers.length, mockPlayers[1]!.currentTime, mockPlayers[1]!.playing]).toEqual([2, 25, false]);
    await d.unmount();
  });
  it('a song: cover, name, artist', async () => {
    const d = await open([song]);
    await act(async () => mockPlayers[0]!.emit('statusChange', { status: 'readyToPlay' }));
    expect(words(d.all())).toEqual(expect.arrayContaining(['Song 0', 'Ana Reyes', '3:24']));
    await tap(byLabel(d.all(), 'Play'));
    expect(mockPlayers[0]!.playing).toBe(true);
    await d.unmount();
  });
});

describe('cannot be shown', () => {
  it.each([
    ['yes', 'This phone can’t preview this file. You can still try casting it.'],
    ['gone', 'File not found'],
    ['unreachable', 'Can’t reach Camera'],
  ])('the player fails, the file opens: %s', async (opens, text) => {
    mockOpens = opens;
    const d = await open([film]);
    await act(async () => mockPlayers[0]!.emit('statusChange', { status: 'error' }));
    await settle();
    expect(words(d.all())).toContain(text);
    expect(byLabel(d.all(), 'Cast')).toBeTruthy();
    if (opens === 'unreachable') {
      await tap(byLabel(d.all(), 'Try again'));
      await settle();
      expect(mockPlayers).toHaveLength(2);
    }
    await d.unmount();
  });
  it('the network folder does not answer', async () => {
    mockOpens = 'unreachable';
    mockSource = () => Promise.reject(new Error('offline'));
    const d = await open([{ ...film, source: 'smb', folder: 'Home NAS › Movies' }]);
    expect(words(d.all())).toContain('Can’t reach Home NAS');
    await d.unmount();
  });
});

it('started again by the system on this page: goes back', async () => {
  jest.spyOn(jest.requireActual('../viewing') as typeof import('../viewing'), 'useViewing').mockReturnValue(null);
  const d = await draw(<Viewer />);
  expect(mockBack).toHaveBeenCalled();
  await d.unmount();
  jest.restoreAllMocks();
});

describe.each([['photo', [photos[0]!]], ['film', [film]], ['song', [song]]] as const)('%s', (_, items) => {
  it.each(WINDOWS)('$width dp, text × $fontScale', async (w) => {
    mockWindow = { ...w, scale: 3 };
    const d = await open(items);
    await act(async () => mockPlayers[0]?.emit('statusChange', { status: 'readyToPlay' }));
    checkRules(d.all());
    await d.unmount();
  });
});

describe('zoom', () => {
  const screen = { width: 360, height: 780 };
  it('a wide photo: whole on the screen, no empty edge when it is close', () => {
    const picture = fitted(screen, { width: 4000, height: 3000 });
    expect(picture).toEqual({ width: 360, height: 270 });
    expect(within({ scale: 2, x: 500, y: 50 }, screen, picture)).toEqual({ scale: 2, x: 180, y: 0 });
    expect(within({ scale: 4, x: -999, y: 999 }, screen, picture)).toEqual({ scale: 4, x: -540, y: 150 });
    expect(within({ scale: 99, x: 0, y: 0 }, screen, picture).scale).toBe(6);
  });
  it('what is under the fingers stays there', () => {
    const at = { x: 300, y: 100 };
    const z = zoomAt(zoomAt(FIT, 2, at, screen), 5, at, screen);
    // The point of the picture that was at `at` when it was not zoomed.
    expect(180 + z.x + (300 - 180) * z.scale).toBeCloseTo(300);
    expect(390 + z.y + (100 - 390) * z.scale).toBeCloseTo(100);
  });
});
