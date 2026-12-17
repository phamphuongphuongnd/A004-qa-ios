/** S-05 as it is drawn, on both systems. */
import 'react-native-gesture-handler/jestSetup';

import { act, useEffect } from 'react';

import type { MediaItem } from '@/media/types';
import { cast } from '@/state';
import { byLabel, draw, tap } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';
import { closeTvPicker, useTvPickerOpen } from '@/ui/tvPicker';

import { ShareSheet } from '../ShareSheet';
import { doneWithShared, listenForShares } from '../shared';
import { makePhone } from '../testing/phone';
import { checkRules, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '../testing/screen';

const mockPhone = makePhone();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
const mockBack = jest.fn();
const mockReplace = jest.fn();
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), replace: (to: unknown) => mockReplace(to), canGoBack: () => true, back: () => mockBack() } }));
let mockIos = false;
jest.mock('@/ui/platform', () => ({ get IS_IOS() { return mockIos; }, get IS_ANDROID() { return !mockIos; } }));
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
let mockShare: (f: { items: MediaItem[]; refused: number; onlyNow: string[] }) => void = () => {};
jest.mock('@/sources/share', () => ({ onShare: (l: typeof mockShare) => ((mockShare = l), () => {}) }));
jest.mock('@/sources/native', () => ({ isIos: false }));
jest.mock('@shopify/flash-list', () => jest.requireActual('../testing/flashList'));

beforeAll(() => {
  startController();
  listenForShares();
});
let castSpy: jest.SpyInstance;
beforeEach(async () => {
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  mockIos = false;
  for (const f of [mockPush, mockBack, mockReplace]) f.mockClear();
  hideToast();
  closeTvPicker();
  doneWithShared();
  quickSheets();
  await noTv();
  castSpy = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false });
});
afterEach(() => castSpy.mockRestore());

const twelve = Array.from({ length: 12 }, (_, i) => mockPhone.item(i ? 'photo' : 'video', i));
let picker = false;
function Picker() {
  const open = useTvPickerOpen();
  useEffect(() => void (picker = open));
  return null;
}
const open = async (items: MediaItem[], refused = 0) => {
  mockShare({ items, refused, onlyNow: [] });
  const d = await draw(<><ShareSheet /><Picker /></>, { width: mockWindow.width, height: mockWindow.height, theme: mockWindow.fontScale === 2 ? 'dark' : 'light' });
  await settle();
  return d;
};

it('12 files, two left out; with a TV "Cast now" plays them and goes to the player', async () => {
  await setCast({ phase: 'connected', tv: TV });
  const d = await open(twelve, 2);
  expect(mockPush).toHaveBeenCalledWith('/share');
  expect(words(d.all())).toEqual(expect.arrayContaining(['Cast to TV', '+8', '12 items', '2 files can’t be cast and were left out.', 'Living Room TV', 'Connected']));
  await tap(byLabel(d.all(), 'Cast now'));
  expect(castSpy).toHaveBeenCalledWith(twelve);
  expect(mockReplace).toHaveBeenCalledWith('/player');
  await d.unmount();
});

it('into the queue, then closed', async () => {
  const d = await open(twelve.slice(0, 1));
  expect(words(d.all())).toEqual(expect.arrayContaining(['1 item', 'Choose a TV']));
  await tap(byLabel(d.all(), 'Add to queue'));
  expect(toasts.get()?.message).toBe('Added to queue');
  expect(mockBack).toHaveBeenCalled();
  await d.unmount();
});

it('closed with Back (the screen only goes away): the next share opens the sheet again, with its own files', async () => {
  const first = await open(twelve);
  await first.unmount();
  mockPush.mockClear();
  const d = await open(twelve.slice(0, 1));
  expect(mockPush).toHaveBeenCalledWith('/share');
  expect(words(d.all())).toContain('1 item');
  await d.unmount();
});

it('a file nobody can open', async () => {
  const d = await open([], 1);
  expect(words(d.all())).toEqual(expect.arrayContaining(['TVBeam can’t open this type of file.', 'You can cast photos, videos and music.']));
  await tap(byLabel(d.all().filter((n) => n.props.testID !== 'sheet-handle'), 'Close'));
  expect(mockBack).toHaveBeenCalled();
  await d.unmount();
});

describe('no TV yet', () => {
  beforeEach(() => castSpy.mockImplementation(() => {
    (cast() as unknown as { set(p: object): void }).set({ waitingForTv: true });
    return { result: 'needsTv', truncated: false };
  }));
  it('Android: S-10 over the sheet, which is still there when nothing was chosen', async () => {
    const d = await open(twelve);
    await tap(byLabel(d.all(), 'Cast now'));
    expect(picker).toBe(true);
    expect(mockBack).not.toHaveBeenCalled();
    expect(words(d.all())).toContain('12 items');
    await d.unmount();
  });
  it('iPhone: the sheet makes room for S-10 and comes back with the same files', async () => {
    mockIos = true;
    const d = await open(twelve);
    await tap(byLabel(d.all(), 'Choose a TV'));
    expect([mockBack.mock.calls.length, picker]).toEqual([1, true]);
    await d.unmount();
    mockPush.mockClear();
    await act(async () => cast().cancelConnect());
    await setCast({ waitingForTv: false });
    expect(mockPush).toHaveBeenCalledWith('/share');
  });
});

describe.each(WINDOWS)('$width dp, text × $fontScale', (w) => {
  it.each([['files', twelve, 3], ['nothing usable', [], 1]] as const)('%s', async (_, items, refused) => {
    mockWindow = { ...w, scale: 3 };
    const d = await open([...items], refused);
    checkRules(d.all());
    await d.unmount();
  });
});
