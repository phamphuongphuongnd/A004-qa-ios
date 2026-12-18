/** S-15 and "Choose music", with the real controller, database and lists of songs. */
import { act } from 'react';
import { View } from 'react-native';

import { addToPlaylist, createPlaylist, db } from '@/db';
import { makePhone } from '@/features/library/testing/phone';
import { checkRules, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '@/features/library/testing/screen';
import { forgetLists } from '@/features/library/useLibraryList';
import { prepareSlideshow } from '@/features/library/viewing';
import type { MediaItem } from '@/media/types';
import { cast } from '@/state';
import { byId, byLabel, draw, flat, tap, type Node } from '@/ui/testing';
import { hideToast } from '@/ui/toasts';
import { closeTvPicker, useTvPickerOpen } from '@/ui/tvPicker';

import { chooseMusic, musicName, tracksOf } from '../slideshow/music';
import { MusicPicker } from '../slideshow/MusicPicker';
import { musicButtonBelow, SlideshowSetup } from '../slideshow/Setup';

const mockPhone = makePhone();
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: new Proxy({}, { get: (_t, k) => (k === 'canGoBack' ? () => true : (mockRouter as Record<string | symbol, unknown>)[k]) }) }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/slideshow' };
});
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/ui/platform', () => ({ IS_IOS: false, IS_ANDROID: true }));
jest.mock('@/db', () => (jest.requireActual('@/features/library/testing/db') as typeof import('@/features/library/testing/db')).testDbModule());
jest.mock('@/sources/library', () => new Proxy({}, { get: (_, key) => (key === '__esModule' ? true : mockPhone.library[key as keyof typeof mockPhone.library]) }));
jest.mock('@/sources/files', () => ({}));
jest.mock('@/media/probe', () => ({ probeMedia: async () => null }));
jest.mock('@shopify/flash-list', () => jest.requireActual('@/features/library/testing/flashList'));

const photo = (i: number): MediaItem => ({ key: `p${i}`, kind: 'photo', source: 'library', uri: `content://p${i}`, name: `IMG_${i}.jpg` });
const song = (name: string, uri = `content://${name}`): MediaItem => ({ key: name, kind: 'audio', source: 'library', uri, name, artist: 'Ana Reyes', durationMs: 204_000 });
const PHOTOS = Array.from({ length: 24 }, (_, i) => photo(i));
const boxes = (all: Node[]) => all.filter((n) => n.props.accessibilityRole === 'checkbox');
const ticked = (all: Node[], role: string) => all.filter((n) => n.props.accessibilityRole === role && n.props.accessibilityState?.checked).map((n) => String(n.props.accessibilityLabel));
const flatStyle = (n: Node) => flat(n.props.style as never);
const Picker = () => <View testID={useTvPickerOpen() ? 'picker-open' : 'picker-closed'} />;

beforeAll(() => void startController());
beforeEach(async () => {
  jest.restoreAllMocks();
  Object.assign(mockPhone, { songs: 40, access: 'all', answer: 'all', broken: false, silent: false, locked: false });
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  Object.values(mockRouter).forEach((f) => f.mockClear());
  forgetLists();
  hideToast();
  quickSheets();
  await act(async () => closeTvPicker());
  await noTv();
  await setCast({ phase: 'connected', tv: TV });
  prepareSlideshow(PHOTOS);
  mockRouter.push.mockClear();
});

it('what the mockup shows; the time of a round follows the chips', async () => {
  const d = await draw(<SlideshowSetup />);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Slideshow', '24 photos', 'Time per photo', 'Shuffle', 'Repeat', 'Background music', 'None', 'Music plays on this phone, not on the TV.', 'About 2 min per round', 'Start slideshow']));
  expect(ticked(d.all(), 'radio')).toEqual(['5 s']);
  expect(ticked(d.all(), 'switch')).toEqual(['Repeat']);
  await tap(byLabel(d.all(), '60 s'));
  expect(words(d.all())).toContain('About 24 min per round');
});

it('Manual: after the seconds, on its own line at 360 dp; no time per round; it goes to the controller as 0', async () => {
  const start = jest.spyOn(cast(), 'startSlideshow').mockReturnValue({ result: 'started', truncated: false });
  const d = await draw(<SlideshowSetup />);
  const manual = byLabel(d.all(), 'Manual')!;
  // The seconds keep their row of equal columns; Manual is not stretched into it.
  expect([flatStyle(byLabel(d.all(), '3 s')!).flexGrow, flatStyle(manual).flexGrow]).toEqual([1, undefined]);
  await tap(manual);
  expect(ticked(d.all(), 'radio')).toEqual(['Manual']);
  expect(words(d.all())).toContain('Tap Next or swipe to change the photo');
  expect(words(d.all()).some((w) => w.includes('per round'))).toBe(false);
  await tap(byLabel(d.all(), 'Start slideshow'));
  expect(start).toHaveBeenCalledWith(PHOTOS, { seconds: 0, shuffle: false, repeat: true, music: undefined });
});

it('"Choose music" goes under the name on a 320 dp phone and at big text, beside it from 360 dp', () => {
  expect([musicButtonBelow(320, false), musicButtonBelow(359, false), musicButtonBelow(360, false), musicButtonBelow(411, true)]).toEqual([true, true, false, true]);
});

it('"Start slideshow" gives the choices to the controller and opens the player', async () => {
  const start = jest.spyOn(cast(), 'startSlideshow').mockReturnValue({ result: 'started', truncated: false });
  const d = await draw(<SlideshowSetup />);
  await tap(byLabel(d.all(), '10 s'));
  await tap(byLabel(d.all(), 'Shuffle'));
  await tap(byLabel(d.all(), 'Repeat'));
  await tap(byLabel(d.all(), 'Start slideshow'));
  expect(start).toHaveBeenCalledWith(PHOTOS, { seconds: 10, shuffle: true, repeat: false, music: undefined });
  expect(mockRouter.replace).toHaveBeenCalledWith('/player');
});

it('the choices are there the next time', async () => {
  cast().startSlideshow(PHOTOS, { seconds: 15, shuffle: true, repeat: false });
  const all = (await draw(<SlideshowSetup />)).all();
  expect([ticked(all, 'radio'), ticked(all, 'switch')]).toEqual([['15 s'], ['Shuffle']]);
  cast().startSlideshow(PHOTOS, { seconds: 5, shuffle: false, repeat: true });
});

it('no TV: "Choose a TV" keeps the photos and opens the list of TVs', async () => {
  await noTv();
  const d = await draw(<><SlideshowSetup /><Picker /></>);
  expect(byLabel(d.all(), 'Start slideshow')).toBeUndefined();
  await tap(byLabel(d.all(), 'Choose a TV'));
  expect(byId(d.all(), 'picker-open')).toBeTruthy();
  expect(mockRouter.back).toHaveBeenCalled();
  // The old queue stays until a TV is there; then these photos start.
  expect(cast().getSnapshot().waitingForTv).toBe(true);
});

it('AirPlay shows no photos: it says what does, and offers another TV', async () => {
  await setCast({ tv: { ...TV!, capabilities: { ...TV!.capabilities, photo: false } } });
  const all = (await draw(<SlideshowSetup />)).all();
  expect(words(all)).toContain('AirPlay plays videos and music. For photos, use Google Cast, a web browser or Screen Mirroring.');
  expect(byLabel(all, 'Choose another TV')).toBeTruthy();
  expect(byLabel(all, 'Start slideshow')).toBeUndefined();
});

it('music: several songs in the order of the ticks, and back to none', async () => {
  const d = await draw(<SlideshowSetup />);
  await tap(byLabel(d.all(), 'Choose music'));
  expect(mockRouter.push).toHaveBeenCalledWith('/slideshow/music');
  const page = await draw(<MusicPicker />);
  await settle(20);
  const names = boxes(page.all()).map((n) => String(n.props.accessibilityLabel));
  expect(names.length).toBeGreaterThan(5);
  await tap(boxes(page.all())[2]);
  await tap(boxes(page.all())[0]);
  expect(ticked(page.all(), 'checkbox')).toEqual([names[0], names[2]]);
  expect(words(page.all())).toContain('2 songs');
  await tap(byLabel(page.all(), 'Done'));
  expect(words(d.all())).toContain('2 songs');

  const start = jest.spyOn(cast(), 'startSlideshow').mockReturnValue({ result: 'started', truncated: false });
  await tap(byLabel(d.all(), 'Start slideshow'));
  expect(start.mock.calls[0]![1].music!.map((m) => m.name)).toEqual([names[2], names[0]].map((n) => n!.split(',')[0]));

  await tap(byLabel(d.all(), 'Change'));
  const again = await draw(<MusicPicker />);
  await settle(20);
  expect(ticked(again.all(), 'checkbox')).toEqual([names[0], names[2]]);
  await tap(boxes(again.all())[0]);
  await tap(boxes(again.all())[2]);
  await tap(byLabel(again.all(), 'Done'));
  expect(words(d.all())).toContain('None');
});

it('music: a playlist, only with the songs this phone can play', async () => {
  const made = createPlaylist(db, 'Road trip', [song('A'), song('NAS song', 'smb://1/b.mp3'), song('C'), { ...song('film'), kind: 'video' }], 1);
  createPlaylist(db, 'Only films', [{ ...song('film'), kind: 'video' }], 1);
  expect(made.ok).toBe(true);
  const done = jest.fn();
  chooseMusic(null, done);
  const d = await draw(<MusicPicker />);
  await tap(byLabel(d.all(), 'Playlists'));
  expect(words(d.all())).toContain('A playlist plays in its own order.');
  expect(d.all().filter((n) => n.props.accessibilityRole === 'radio').map((n) => n.props.accessibilityLabel)).toEqual(['Songs', 'Playlists', 'Road trip, 2 songs']);
  await tap(byLabel(d.all(), 'Road trip, 2 songs'));
  await tap(byLabel(d.all(), 'Done'));
  const chosen = done.mock.calls[0]![0];
  expect([chosen.playlist.name, chosen.items.map((i: MediaItem) => i.name), musicName(chosen)]).toEqual(['Road trip', ['A', 'C'], 'Road trip']);
  if (made.ok) addToPlaylist(db, made.id, [song('D')], 2);
  expect(tracksOf([{ ...song('x'), locked: true }, song('y')]).map((i) => i.name)).toEqual(['y']);
});

it('"Choose music" without permission, without music, broken', async () => {
  chooseMusic(null, jest.fn());
  mockPhone.access = 'ask';
  let d = await draw(<MusicPicker />);
  await settle(20);
  expect(byLabel(d.all(), 'Allow access')).toBeTruthy();
  mockPhone.access = 'all';
  mockPhone.songs = 0;
  forgetLists();
  d = await draw(<MusicPicker />);
  await settle(20);
  expect(byId(d.all(), 'songs')).toBeUndefined();
  mockPhone.broken = true;
  forgetLists();
  d = await draw(<MusicPicker />);
  await settle(20);
  expect(byLabel(d.all(), 'Try again')).toBeTruthy();
});

it('opened again by the system, without photos: goes back', async () => {
  const viewing = jest.requireActual('@/features/library/viewing') as typeof import('@/features/library/viewing');
  jest.spyOn(viewing, 'useSlideshowItems').mockReturnValue([]);
  await draw(<SlideshowSetup />);
  expect(mockRouter.back).toHaveBeenCalled();
});

it.each(WINDOWS)('rules at $width × $height, text × $fontScale', async (w) => {
  mockWindow = { ...w, scale: 2 };
  checkRules((await draw(<SlideshowSetup />, w)).all());
  chooseMusic(null, jest.fn());
  const page = await draw(<MusicPicker />, w);
  await settle(20);
  checkRules(page.all());
});
