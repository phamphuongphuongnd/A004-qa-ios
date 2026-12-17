/** S-06 as it is drawn. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { cast } from '@/state';
import { byLabel, draw, tap, type Node } from '@/ui/testing';
import { hideToast } from '@/ui/toasts';

import { remembered } from '../remembered';
import { SearchScreen } from '../SearchScreen';
import { makePhone } from '../testing/phone';
import { checkRules, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '../testing/screen';
import { forgetLists } from '../useLibraryList';
import { viewingNow } from '../viewing';

const mockPhone = makePhone();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true, back: () => mockPush('back') } }));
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
  mockPush.mockClear();
  remembered.setSearches([]);
  forgetLists();
  hideToast();
  quickSheets();
  await noTv();
  castSpy = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false });
});
afterEach(() => castSpy.mockRestore());

const open = async () => {
  const d = await draw(<SearchScreen />, { width: mockWindow.width, height: mockWindow.height, theme: mockWindow.fontScale === 2 ? 'dark' : 'light' });
  await settle(10);
  return d;
};
const field = (all: Node[]) => all.find((n) => n.type === 'TextInput')!;
const type = async (d: Awaited<ReturnType<typeof open>>, text: string) => {
  await act(async () => field(d.all()).props.onChangeText(text));
  await settle(260);
};

it('groups in order, six of each, "See all"; what was opened is remembered', async () => {
  const d = await open();
  await type(d, 'beach');
  const all = words(d.all());
  const at = ['Videos', 'Music', 'Albums', 'Photos'].map((w) => all.indexOf(w));
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(at[0]).toBeGreaterThanOrEqual(0);
  expect(all).toEqual(expect.arrayContaining(['Beach day 0.mp4', '0:48 · Dec 16, 2026', '148 photos', 'Network folders aren’t searched.']));
  expect(all.filter((w) => w === 'See all')).toHaveLength(1);
  expect(remembered.searches()).toEqual([]);
  await tap(byLabel(d.all(), 'IMG_2.jpg, Photo'));
  await settle(30);
  expect(mockPush).toHaveBeenCalledWith('/preview');
  expect(viewingNow()).toMatchObject({ index: 2, items: { length: 500 } });
  expect(remembered.searches()).toEqual(['beach']);
  await tap(byLabel(d.all(), 'See all'));
  await settle(40);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Photos', '“beach”', 'December 2026']));
  await tap(byLabel(d.all(), 'Back'));
  expect(words(d.all())).toContain('Videos');
  await d.unmount();
});

it('what was typed is bold in the names, the spoken name is whole', async () => {
  const d = await open();
  await type(d, 'beach');
  expect(words(d.all())).toContain('Beach');
  expect(byLabel(d.all(), 'Beach day 1.mp4, 0:49 · Dec 16, 2026')).toBeTruthy();
  await d.unmount();
});

it('with a TV a tap casts the results of that kind', async () => {
  await setCast({ phase: 'connected', tv: TV });
  const d = await open();
  await type(d, 'beach');
  await tap(byLabel(d.all(), 'Beach day 1.mp4, 0:49 · Dec 16, 2026'));
  await settle(30);
  expect(castSpy.mock.calls[0]![0]).toHaveLength(2);
  expect(castSpy.mock.calls[0]![1]).toEqual({ startIndex: 1 });
  await d.unmount();
});

it('recent searches: tap, remove one, clear; Cancel goes back', async () => {
  remembered.setSearches(['beach', 'cake']);
  const d = await open();
  expect(words(d.all())).toEqual(expect.arrayContaining(['Recent searches', 'beach', 'cake', 'Clear']));
  await tap(byLabel(d.all(), 'Remove cake'));
  expect(words(d.all())).not.toContain('cake');
  await tap(byLabel(d.all(), 'beach'));
  await settle(260);
  expect(words(d.all())).toContain('Videos');
  await act(async () => field(d.all()).props.onChangeText(''));
  await tap(byLabel(d.all(), 'Clear'));
  expect(words(d.all())).not.toContain('Recent searches');
  await tap(byLabel(d.all(), 'Cancel'));
  expect(mockPush).toHaveBeenCalledWith('back');
  await d.unmount();
});

it('the library fails, then answers', async () => {
  mockPhone.broken = true;
  const d = await open();
  await type(d, 'beach');
  expect(words(d.all())).toContain('Try again');
  mockPhone.broken = false;
  await tap(byLabel(d.all(), 'Try again'));
  await settle(260);
  expect(words(d.all())).toContain('Videos');
  await d.unmount();
});

describe.each([
  ['results', 'beach', {}, ['Albums']],
  ['nothing', 'nothing', {}, ['Nothing found for “nothing”', 'Check the spelling, or look in an album or folder.']],
  ['no access', 'nothing', { access: 'ask' }, ['Allow access']],
  ['recent', '', {}, ['Recent searches']],
] as const)('%s', (_, query, phone, texts) => {
  it.each(WINDOWS)('$width dp, text × $fontScale', async (w) => {
    Object.assign(mockPhone, phone);
    remembered.setSearches(['cake']);
    mockWindow = { ...w, scale: 3 };
    const d = await open();
    if (query) await type(d, query);
    expect(words(d.all())).toEqual(expect.arrayContaining([...texts]));
    checkRules(d.all());
    await d.unmount();
  });
});
