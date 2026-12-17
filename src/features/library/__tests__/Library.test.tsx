/** S-02 as it is drawn, with a fake phone library, the real controller and database. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { db, isFavorite, listPlaylists } from '@/db';
import { cast } from '@/state';
import { byId, byLabel, draw, tap } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';

import { Library } from '../Library';
import { remembered } from '../remembered';
import { makePhone } from '../testing/phone';
import { checkRules, hold, noTv, setCast, quickSheets, settle, startController, TV, WINDOWS, words } from '../testing/screen';
import { forgetLists } from '../useLibraryList';
import { viewingNow } from '../viewing';

const mockPhone = makePhone();
const mockPush = jest.fn();
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true, back: jest.fn() } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({ setOptions: () => {} }), usePreventRemove: () => {} };
});
jest.mock('@/db', () => (jest.requireActual('@/features/network/testing/db') as typeof import('@/features/network/testing/db')).networkDbModule());
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/sources/library', () => new Proxy({}, { get: (_, key) => (key === '__esModule' ? true : mockPhone.library[key as keyof typeof mockPhone.library]) }));
jest.mock('@/sources/files', () => ({ openFromFiles: async () => ({ items: [], refused: 0, onlyNow: [] }) }));
jest.mock('@/media/probe', () => ({ probeMedia: async () => ({ container: 'mov', videoCodec: 'hevc', audio: [{ codec: 'aac' }], subtitles: [] }) }));
jest.mock('@/net', () => ({ lanNetwork: () => ({ onWifiChange: () => () => {} }) }));
jest.mock('@/sources/smb', () => ({ smb: { available: true, forget: async () => {} } }));
jest.mock('@/sources/mediaServer', () => ({ mediaServers: { availability: async () => 'ready', discover: async (found: (s: object) => void) => found({ id: 'nas', name: 'Home NAS', brand: 'Synology', descriptionUrl: 'http://192.0.2.10/' }) } }));
jest.mock('@shopify/flash-list', () => jest.requireActual('../testing/flashList'));

beforeAll(() => void startController());
beforeEach(async () => {
  Object.assign(mockPhone, { photos: 500, videos: 40, access: 'all', answer: 'all', broken: false, silent: false, groups: undefined });
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  mockPush.mockClear();
  remembered.setSource('photos');
  forgetLists();
  hideToast();
  quickSheets();
  await noTv();
});

const open = async () => {
  const d = await draw(<Library />, { width: mockWindow.width, height: mockWindow.height });
  await settle(40);
  return d;
};

it('photos by month; a tap shows the photo on the phone, with a TV it is cast', async () => {
  const d = await open();
  expect(words(d.all())).toEqual(expect.arrayContaining(['Library', 'Connect', 'December 2026', 'Newest', 'Photos', 'Albums']));
  const tile = byLabel(d.all(), 'IMG_1.jpg, Photo')!;
  expect(tile.props.style).toBeTruthy();
  await tap(tile);
  expect(mockPush).toHaveBeenCalledWith('/preview');
  expect(viewingNow()?.index).toBe(1);
  await setCast({ phase: 'connected', tv: TV });
  const spy = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false });
  await tap(byLabel(d.all(), 'IMG_1.jpg, Photo'));
  await settle();
  expect(spy.mock.calls[0]![0]).toHaveLength(500);
  expect(spy.mock.calls[0]![1]).toEqual({ startIndex: 1 });
  spy.mockRestore();
  await d.unmount();
});

it('choosing several: the bar, "Select all", favorite, into a new playlist', async () => {
  const d = await open();
  await hold(d, 'IMG_0.jpg, Photo');
  expect(words(d.all())).toEqual(expect.arrayContaining(['1 selected', 'Select all', 'Cast', 'Add to queue', 'Add to playlist']));
  expect(byLabel(d.all(), 'IMG_0.jpg, Photo')!.props.accessibilityState).toMatchObject({ checked: true });
  await tap(byLabel(d.all(), 'IMG_2.jpg, Photo'));
  expect(words(d.all())).toContain('2 selected');
  checkRules(d.all());
  await tap(byLabel(d.all(), 'Favorite'));
  await settle();
  expect([isFavorite(db, 'p0'), isFavorite(db, 'p1'), isFavorite(db, 'p2')]).toEqual([true, false, true]);
  expect(toasts.get()?.message).toBe('Kept in Favorites.');
  expect(words(d.all())).toContain('Library');

  await hold(d, 'IMG_3.jpg, Photo');
  await tap(byLabel(d.all(), 'Select all'));
  expect(words(d.all())).toContain('500 selected');
  await tap(byLabel(d.all(), 'Add to playlist'));
  await settle(50);
  await tap(byLabel(d.all(), 'New playlist'));
  await settle(800);
  const field = d.all().find((n) => n.type === 'TextInput')!;
  await act(async () => field.props.onChangeText('Trip'));
  await tap(byLabel(d.all(), 'Create'));
  await settle();
  expect(listPlaylists(db)).toMatchObject([{ name: 'Trip', count: 500 }]);
  expect(toasts.get()?.message).toBe('Added to playlist');
  expect(words(d.all())).toContain('Library');
  await d.unmount();
});

it('videos have their length and "!"; the chip is remembered', async () => {
  const d = await open();
  await tap(byLabel(d.all(), 'Videos'));
  await settle(50);
  expect(words(d.all())).toEqual(expect.arrayContaining(['0:48', 'Folders']));
  expect(remembered.source()).toBe('videos');
  await d.unmount();
});

it.each(WINDOWS)('the chip "Network": the servers at home, $width dp, text × $fontScale', async (w) => {
  mockWindow = { ...w, scale: 3 };
  const d = await open();
  await tap(byLabel(d.all(), 'Network'));
  await settle(20);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Library', 'Home NAS']));
  expect(remembered.source()).toBe('network');
  checkRules(d.all());
  await d.unmount();
});

it('albums: cover, name, how many; files outside every folder; opens S-03', async () => {
  const d = await open();
  await tap(byLabel(d.all(), 'Albums'));
  await settle();
  expect(words(d.all())).toEqual(expect.arrayContaining(['Summer trip', '148 photos', 'Phone storage', '1 photo']));
  await tap(byLabel(d.all(), 'Summer trip, 148 photos'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/album/[id]', params: { id: 'photo-trip', name: 'Summer trip' } });
  await d.unmount();
});

it('sort: the sheet, then the new order', async () => {
  const d = await open();
  await tap(byLabel(d.all(), 'Sort: Newest'));
  await settle(50);
  await tap(byLabel(d.all(), 'Name'));
  await settle(800);
  expect(byLabel(d.all(), 'Sort: Name')).toBeTruthy();
  expect(words(d.all())).not.toContain('December 2026');
  await d.unmount();
});

const STATES: [string, Partial<typeof mockPhone>, string[]][] = [
  ['not asked yet', { access: 'ask' }, ['TVBeam can’t see your photos', 'Allow access', 'Open from Files']],
  ['refused for good', { access: 'blocked' }, ['Open settings', 'Open from Files']],
  ['12 photos shared', { access: 'some', photos: 12 }, ['You shared 12 photos', 'Manage', 'December 2026']],
  ['no photos', { photos: 0 }, ['No photos on this phone', 'Open from Files']],
  ['library broken', { broken: true }, ['Something went wrong', 'Try again']],
  ['loading', { silent: true }, ['Library', 'Photos']],
  ['full', {}, ['December 2026']],
];
describe.each(STATES)('%s', (_, phone, texts) => {
  it.each(WINDOWS)('$width dp, text × $fontScale', async (w) => {
    Object.assign(mockPhone, phone);
    mockWindow = { ...w, scale: 3 };
    const d = await draw(<Library />, { width: w.width, height: w.height, theme: w.fontScale === 2 ? 'dark' : 'light' });
    await settle(40);
    expect(words(d.all())).toEqual(expect.arrayContaining(texts));
    checkRules(d.all());
    await d.unmount();
  });
});

it('"Allow access" → the photos', async () => {
  mockPhone.access = 'ask';
  const d = await open();
  await tap(byLabel(d.all(), 'Allow access'));
  await settle(60);
  expect(byLabel(d.all(), 'IMG_5.jpg, Photo')).toBeTruthy();
  expect(byId(d.all(), 'library')).toBeTruthy();
  await d.unmount();
});
