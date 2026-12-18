/** S-20 as drawn, with the real database and controller: three lists, three empty pages, new playlist, clear, choosing. */
import { act } from 'react';

import { addFavorites, addRecent, clearRecents, createPlaylist, db, deletePlaylist, listFavorites, listPlaylists, listRecents, removeFavorite } from '@/db';
import { checkRules, hold, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words, type Drawn } from '@/features/library/testing/screen';
import { viewingNow } from '@/features/library/viewing';
import type { MediaItem } from '@/media/types';
import { cast } from '@/state';
import { byId, byLabel, draw, tap } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';

import { SavedScreen } from '../SavedScreen';

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
const mockOpens = jest.fn();
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.setTimeout(30_000);
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true, back: jest.fn(), dismissTo: (to: string) => mockDismissTo(to) } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/saved', useNavigation: () => ({ setOptions: () => undefined }) };
});
jest.mock('@/ui/platform', () => ({ IS_IOS: false, IS_ANDROID: true }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/db', () => {
  const recents = jest.requireActual('@/db/repos/recents') as typeof import('@/db/repos/recents');
  const { markTablesChanged } = jest.requireActual('@/db/useLive') as typeof import('@/db/useLive');
  return {
    ...(jest.requireActual('@/features/library/testing/db') as typeof import('@/features/library/testing/db')).testDbModule(),
    ...recents,
    clearRecents: (d: never) => {
      recents.clearRecents(d);
      markTablesChanged(['recents']);
    },
  };
});
jest.mock('@/sources/library', () => ({ libraryAccess: async () => 'all' }));
jest.mock('@/sources/files', () => ({ itemStillOpens: (i: MediaItem) => mockOpens(i), itemStillKnown: async () => 'unknown' }));
jest.mock('@/sources/mediaServer', () => ({ mediaServers: {} }));
jest.mock('@/sources/smb', () => ({ smb: {} }));
jest.mock('@/media/probe', () => ({ probeMedia: async () => null }));
jest.mock('@shopify/flash-list', () => jest.requireActual('@/features/library/testing/flashList'));

const item = (name: string, kind: MediaItem['kind'] = 'photo', more: Partial<MediaItem> = {}): MediaItem => ({ key: name, kind, source: 'library', uri: `content://media/${name}`, thumbUri: `content://thumb/${name}`, name, ...more });
const FILM = item('Family film 2025', 'video', { durationMs: 2_885_000 });
const TRIP = item('Summer trip');
const SONG = item('Morning Light', 'audio', { durationMs: 247_000, artist: 'The Pines', thumbUri: undefined });
const show = async (w: (typeof WINDOWS)[number] = { width: 360, height: 780, fontScale: 1 }) => {
  mockWindow = { ...w, scale: 3 };
  return draw(<SavedScreen />, { ...w, theme: w.fontScale === 2 ? 'dark' : 'light' });
};
const pick = (d: Drawn, chip: string) => tap(byLabel(d.all(), chip));
/** Longer than the pause in which answers about lost files are collected. */
const looked = () => settle(320);

beforeAll(() => void startController());
beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  mockOpens.mockResolvedValue('yes');
  hideToast();
  quickSheets();
  await noTv();
  await act(async () => {
    clearRecents(db);
    listFavorites(db).forEach((f) => removeFavorite(db, f.itemKey));
    listPlaylists(db).forEach((p) => deletePlaylist(db, p.id));
  });
});
const fill = () => {
  createPlaylist(db, 'Sunday dinner', [TRIP, FILM, SONG], 1);
  createPlaylist(db, 'Trip highlights', [TRIP], 2);
  addFavorites(db, [FILM, TRIP, SONG], 3);
  const now = Date.now();
  addRecent(db, SONG, 'Bedroom Samsung', now - 3 * 86_400_000);
  addRecent(db, TRIP, null, now - 86_400_000);
  addRecent(db, FILM, 'Living Room TV', now);
};

describe.each(WINDOWS)('$width × $height, text × $fontScale', (w) => {
  it.each(['Playlists', 'Favorites', 'Recent'])('%s: full and empty', async (chip) => {
    let d = await show(w);
    await pick(d, chip);
    checkRules(d.all());
    expect(words(d.all())).toContain({ Playlists: 'No playlists yet', Favorites: 'No favorites yet', Recent: 'Nothing cast yet' }[chip]);
    await d.unmount();
    fill();
    d = await show(w);
    await pick(d, chip);
    await looked();
    checkRules(d.all());
    await d.unmount();
  });
});

it('Playlists: "New playlist" first, then the last changed; a tap opens it', async () => {
  fill();
  const d = await show();
  expect(words(d.all())).toEqual(expect.arrayContaining(['New playlist', 'Trip highlights', '1 item', 'Sunday dinner', '3 items']));
  expect(words(d.all()).indexOf('Trip highlights')).toBeLessThan(words(d.all()).indexOf('Sunday dinner'));
  await tap(byLabel(d.all(), 'Sunday dinner, 3 items'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/playlist/[id]', params: { id: listPlaylists(db)[1]!.id } });
  await d.unmount();
});

it('New playlist: says what is wrong with the name, then the card is there', async () => {
  createPlaylist(db, 'Movie night', [], 1);
  const d = await show();
  await tap(byLabel(d.all(), 'New playlist'));
  const write = (text: string) => act(async () => d.all().find((n) => n.type === 'TextInput')!.props.onChangeText(text));
  await tap(byLabel(d.all(), 'Create'));
  expect(words(d.all())).toContain('Enter a name.');
  await write('  movie NIGHT ');
  await tap(byLabel(d.all(), 'Create'));
  expect(words(d.all())).toContain('You already have a playlist with this name.');
  await write(' Kids ');
  await tap(byLabel(d.all(), 'Create'));
  await settle(30);
  expect(listPlaylists(db).map((p) => p.name).sort()).toEqual(['Kids', 'Movie night']);
  expect(byLabel(d.all(), 'Kids, 0 items')).toBeTruthy();
  expect(d.all().some((n) => n.type === 'TextInput')).toBe(false);
  await d.unmount();
});

it('empty pages lead on', async () => {
  const d = await show();
  await tap(byLabel(d.all(), 'New playlist'));
  expect(d.all().some((n) => n.type === 'TextInput')).toBe(true);
  await tap(byLabel(d.all(), 'Cancel'));
  for (const chip of ['Favorites', 'Recent']) {
    await pick(d, chip);
    await tap(byLabel(d.all(), 'Browse library'));
  }
  expect(mockDismissTo.mock.calls).toEqual([['/'], ['/']]);
  await d.unmount();
});

it('Recent: by day, with TV and time; a tap shows it on the phone, or casts from there on', async () => {
  fill();
  const d = await show();
  await pick(d, 'Recent');
  const said = words(d.all());
  expect(said.indexOf('Today')).toBeLessThan(said.indexOf('Yesterday'));
  expect(said.some((w) => /^Living Room TV · \d{1,2}:\d\d [AP]M$/.test(w))).toBe(true);
  expect(said.some((w) => /^\d{1,2}:\d\d [AP]M$/.test(w))).toBe(true);
  const row = () => d.all().find((n) => String(n.props.accessibilityLabel).startsWith('Summer trip,'));
  await tap(row());
  expect([viewingNow()?.items.length, viewingNow()?.index, mockPush.mock.calls]).toEqual([3, 1, [['/preview']]]);
  const casting = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false } as never);
  await setCast({ phase: 'connected', tv: TV });
  await tap(row());
  expect(casting).toHaveBeenCalledWith([FILM, TRIP, SONG], { startIndex: 1 });
  await d.unmount();
});

it('Recent: a file that is gone is dim, says why, and does not open; once it is back it does', async () => {
  fill();
  mockOpens.mockImplementation(async (i: MediaItem) => (i.key === TRIP.key ? 'gone' : 'yes'));
  const d = await show();
  await pick(d, 'Recent');
  await looked();
  const lost = () => byLabel(d.all(), 'Summer trip, File not found');
  await tap(lost());
  await settle();
  expect([toasts.get()?.message, mockPush.mock.calls.length]).toEqual(['File not found', 0]);
  mockOpens.mockResolvedValue('yes');
  await tap(lost());
  await settle();
  expect(mockPush).toHaveBeenCalledWith('/preview');
  expect(lost()).toBeUndefined();
  await d.unmount();
});

it('"Clear recent" asks first', async () => {
  fill();
  const d = await show();
  await pick(d, 'Recent');
  await tap(byLabel(d.all(), 'Clear recent'));
  expect(words(d.all())).toEqual(expect.arrayContaining(['Clear recent?', 'The list of things you cast is cleared. Your files stay where they are.']));
  expect(listRecents(db)).toHaveLength(3);
  await tap(byLabel(d.all(), 'Clear'));
  await settle(30);
  expect([listRecents(db), toasts.get()?.message]).toEqual([[], 'Removed']);
  expect(words(d.all())).toContain('Nothing cast yet');
  await d.unmount();
});

describe('Favorites', () => {
  it('a song has its name on the cover; nothing has a ♥', async () => {
    fill();
    const d = await show();
    await pick(d, 'Favorites');
    expect(words(d.all())).toContain('Morning Light');
    expect(words(d.all())).not.toContain('Summer trip');
    expect(d.all().filter((n) => /Favorite$/.test(n.props.accessibilityLabel ?? ''))).toEqual([]);
    await d.unmount();
  });

  it('a long press chooses; "Cast" leaves out what is lost; "Remove favorite" removes them', async () => {
    fill();
    mockOpens.mockImplementation(async (i: MediaItem) => (i.key === FILM.key ? 'gone' : 'yes'));
    const casting = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false } as never);
    const d = await show();
    await pick(d, 'Favorites');
    await looked();
    expect(words(d.all())).toContain('File not found');
    const tile = (name: string) => d.all().find((n) => String(n.props.accessibilityLabel).startsWith(`${name}`) && n.props.onClick)!.props.accessibilityLabel as string;
    await hold(d, tile('Summer trip'));
    expect(words(d.all())).toContain('1 selected');
    await tap(byLabel(d.all(), 'Select all'));
    expect(words(d.all())).toContain('3 selected');
    checkRules(d.all());
    await tap(byLabel(d.all(), 'Cast'));
    await settle();
    expect(casting.mock.calls[0]![0].map((i) => i.name)).toEqual(['Summer trip', 'Morning Light']);
    await hold(d, tile('Summer trip'));
    await tap(byLabel(d.all(), 'Remove favorite'));
    await settle(30);
    expect(listFavorites(db).map((f) => f.itemKey)).toEqual([FILM.key, SONG.key]);
    expect([toasts.get()?.message, byId(d.all(), 'favorites') !== undefined]).toEqual(['Removed from Favorites.', true]);
    expect(words(d.all())).not.toContain('1 selected');
    await d.unmount();
  });
});
