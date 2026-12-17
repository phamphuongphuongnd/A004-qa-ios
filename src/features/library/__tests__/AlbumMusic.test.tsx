/** S-03 and S-04 as they are drawn. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { cast } from '@/state';
import { byLabel, draw, tap } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';

import { Album } from '../Album';
import { Library } from '../Library';
import { MusicPage } from '../Music';
import { remembered } from '../remembered';
import { makePhone } from '../testing/phone';
import { checkRules, hold, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '../testing/screen';
import { forgetLists } from '../useLibraryList';
import { viewingNow } from '../viewing';

const mockPhone = makePhone();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true, back: jest.fn() } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useLocalSearchParams: () => mockParams, useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({ setOptions: () => {} }), usePreventRemove: () => {} };
});
jest.mock('@/db', () => (jest.requireActual('../testing/db') as typeof import('../testing/db')).testDbModule());
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/sources/library', () => new Proxy({}, { get: (_, key) => (key === '__esModule' ? true : mockPhone.library[key as keyof typeof mockPhone.library]) }));
jest.mock('@/sources/files', () => ({ openFromFiles: async () => ({ items: [], refused: 0, onlyNow: [] }) }));
let mockProfile: object = { container: 'mp3', audio: [{ codec: 'mp3' }], subtitles: [] };
jest.mock('@/media/probe', () => ({ probeMedia: async () => mockProfile }));
jest.mock('@/sources/native', () => ({ isIos: false }));
jest.mock('@shopify/flash-list', () => jest.requireActual('../testing/flashList'));

beforeAll(() => void startController());
let castSpy: jest.SpyInstance;
beforeEach(async () => {
  Object.assign(mockPhone, { photos: 500, videos: 40, songs: 214, access: 'all', answer: 'all', broken: false, silent: false, groups: undefined, locked: false });
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  mockParams = { id: '7', name: 'Summer trip' };
  mockPush.mockClear();
  remembered.setSource('music');
  mockProfile = { container: 'mp3', audio: [{ codec: 'mp3' }], subtitles: [] };
  forgetLists();
  hideToast();
  quickSheets();
  await noTv();
  castSpy = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false });
});
afterEach(() => castSpy.mockRestore());

const open = async (ui: React.ReactElement) => {
  const d = await draw(ui, { width: mockWindow.width, height: mockWindow.height, theme: mockWindow.fontScale === 2 ? 'dark' : 'light' });
  await settle(40);
  return d;
};

describe('S-03', () => {
  it('cover, how many of each, no months; "Cast all" with a video plays everything; "Shuffle"', async () => {
    const d = await open(<Album />);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Summer trip', '120 photos · 28 videos', 'Cast all', 'Shuffle']));
    expect(words(d.all())).not.toContain('December 2026');
    await tap(byLabel(d.all(), 'Cast all'));
    await settle();
    expect(castSpy.mock.calls[0]![0]).toHaveLength(148);
    await tap(byLabel(d.all(), 'Shuffle'));
    await settle();
    expect(castSpy.mock.calls[1]![1]).toEqual({ shuffle: true });
    await d.unmount();
  });
  it('photos only → S-15', async () => {
    mockPhone.videos = 0;
    const d = await open(<Album />);
    expect(words(d.all())).toContain('120 photos');
    await tap(byLabel(d.all(), 'Cast all'));
    await settle();
    expect(mockPush).toHaveBeenCalledWith('/slideshow');
    await d.unmount();
  });
  it('choosing several keeps the cover in place and counts photos and videos', async () => {
    const d = await open(<Album />);
    await hold(d, 'IMG_0.jpg, Photo');
    await tap(byLabel(d.all(), 'Select all'));
    expect(words(d.all())).toEqual(expect.arrayContaining(['148 selected', 'Summer trip', 'Add to queue']));
    await tap(byLabel(d.all(), 'Cancel selection'));
    expect(words(d.all())).not.toContain('148 selected');
    await d.unmount();
  });
});

describe('S-04', () => {
  it('songs: total length, artist and length; the menu: cast from here on, Details', async () => {
    const d = await open(<Library />);
    expect(words(d.all())).toEqual(expect.arrayContaining(['214 songs · 12 h 8 min', 'Song 0', 'Ana Reyes · 3:24', 'Play all']));
    await tap(byLabel(d.all(), 'More for Song 3'));
    await settle(50);
    checkRules(d.all());
    await tap(byLabel(d.all(), 'Cast'));
    await settle(800);
    expect(castSpy.mock.calls[0]![0]).toHaveLength(214);
    expect(castSpy.mock.calls[0]![1]).toEqual({ startIndex: 3 });
    mockProfile = { container: 'flac', audio: [{ codec: 'flac' }], subtitles: [] };
    await tap(byLabel(d.all(), 'More for Song 3'));
    await settle(50);
    await tap(byLabel(d.all(), 'Details'));
    await settle(800);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Type', 'Music, 3:24', 'FLAC', 'This track may not play']));
    await d.unmount();
  });
  it('a tap: on the phone without a TV, on the TV with one; a protected track says why', async () => {
    const d = await open(<Library />);
    await tap(byLabel(d.all(), 'Song 2, Ana Reyes · 3:24'));
    expect([mockPush.mock.calls[0]![0], viewingNow()?.index]).toEqual(['/preview', 2]);
    await setCast({ phase: 'connected', tv: TV, status: 'playing' });
    await tap(byLabel(d.all(), 'Song 2, Ana Reyes · 3:24'));
    await settle();
    expect(castSpy).toHaveBeenCalledTimes(1);
    await d.unmount();
    mockPhone.locked = true;
    forgetLists();
    const locked = await open(<Library />);
    await tap(byLabel(locked.all(), 'Song 1, Protected track'));
    expect(toasts.get()?.message).toBe('This track is protected and can’t be cast.');
    await locked.unmount();
  });
  it('artists, albums, folders; nameless ones; opens the page of one', async () => {
    const d = await open(<Library />);
    for (const [chip, nameless] of [['Artists', 'Unknown artist'], ['Albums', 'Unknown album'], ['Folders', 'Phone storage']]) {
      await tap(byLabel(d.all(), chip!));
      await settle(20);
      expect(words(d.all())).toEqual(expect.arrayContaining(['Ana Reyes', '148 songs', nameless, '1 song']));
      checkRules(d.all());
    }
    await tap(byLabel(d.all(), 'Artists'));
    await settle(20);
    await tap(byLabel(d.all(), 'Ana Reyes, 148 songs'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/music/[id]', params: { id: 'audio-trip', by: 'artist', name: 'Ana Reyes', cover: 'content://cover' } });
    await d.unmount();
  });
  it('the page of an album', async () => {
    mockParams = { id: 'x', by: 'album', name: '', cover: '' };
    const d = await open(<MusicPage />);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Unknown album', '9 songs · 31 min', 'Play all']));
    await tap(byLabel(d.all(), 'Play all'));
    await settle();
    expect(castSpy.mock.calls[0]![0]).toHaveLength(9);
    await d.unmount();
  });
});

const SCREENS: [string, () => React.ReactElement, Partial<typeof mockPhone>, string[]][] = [
  ['album', () => <Album />, {}, ['Summer trip', 'Cast all']],
  ['album, empty', () => <Album />, { photos: 0, videos: 0 }, ['Summer trip', 'Nothing here yet']],
  ['album, loading', () => <Album />, { silent: true }, ['Summer trip']],
  ['album, broken', () => <Album />, { broken: true }, ['Try again']],
  ['songs', () => <Library />, {}, ['Play all', 'Song 0']],
  ['songs, no access', () => <Library />, { access: 'ask' }, ['TVBeam can’t see your music', 'Allow access to show the music on your phone.', 'Allow access']],
  ['songs, none', () => <Library />, { songs: 0 }, ['No music on this phone']],
  ['songs, loading', () => <Library />, { silent: true }, ['Songs']],
  ['music page', () => <MusicPage />, {}, ['Summer trip', 'Play all']],
];
describe.each(SCREENS)('%s', (_, ui, phone, texts) => {
  it.each(WINDOWS)('$width dp, text × $fontScale', async (w) => {
    Object.assign(mockPhone, phone);
    mockWindow = { ...w, scale: 3 };
    const d = await open(ui());
    expect(words(d.all())).toEqual(expect.arrayContaining(texts));
    checkRules(d.all());
    await act(async () => undefined);
    await d.unmount();
  });
});
