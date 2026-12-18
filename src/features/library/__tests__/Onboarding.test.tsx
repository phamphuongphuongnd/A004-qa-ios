/** S-01 as it is drawn, on both systems. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { db, getSetting, setSettings } from '@/db';
import { byLabel, draw, tap, type Node } from '@/ui/testing';

import { needsOnboarding } from '@/startup/firstRun';

import { Onboarding } from '../Onboarding';
import { makePhone } from '../testing/phone';
import { checkRules, quickSheets, settle, startController, WINDOWS, words } from '../testing/screen';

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
jest.mock('@/sources/native', () => ({ isIos: false }));
jest.mock('@shopify/flash-list', () => jest.requireActual('../testing/flashList'));

beforeAll(() => void startController());
beforeEach(() => {
  Object.assign(mockPhone, { access: 'ask', answer: 'all' });
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  mockIos = false;
  mockReplace.mockClear();
  setSettings(db, { onboarded: false });
  quickSheets();
});

const open = () => draw(<Onboarding />, { width: mockWindow.width, height: mockWindow.height, theme: mockWindow.fontScale === 2 ? 'dark' : 'light' });
/** Only the page in front is there for the screen reader. */
const front = (all: Node[]) => all.filter((n) => n.props.importantForAccessibility === 'auto' && n.props.accessibilityElementsHidden === false);
const swipe = async (all: Node[], to: number) => {
  const pager = all.find((n) => n.props.testID === 'pages')!;
  await act(async () => {
    pager.props.onScrollBeginDrag({ nativeEvent: {} });
    pager.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: to * mockWindow.width } } });
  });
};

it('Next, Next, "Allow access": the system asks, then the library', async () => {
  const d = await open();
  expect(front(d.all())).toHaveLength(1);
  expect(words(d.all())).toContain('Works with Google Cast devices, many DLNA smart TVs, and any TV or computer with a web browser.');
  await tap(byLabel(d.all(), 'Next'));
  await tap(byLabel(d.all(), 'Next'));
  expect(byLabel(d.all(), 'Skip')).toBeFalsy();
  expect(byLabel(d.all(), 'Next')).toBeFalsy();
  await tap(byLabel(d.all(), 'Allow access'));
  await settle(20);
  expect(mockPhone.access).toBe('all');
  expect(getSetting(db, 'onboarded')).toBe(true);
  expect(mockReplace).toHaveBeenCalledWith('/');
  await d.unmount();
});

it('Skip goes to the question, "Not now" to the library without asking', async () => {
  const d = await open();
  await tap(byLabel(d.all(), 'Skip'));
  await tap(byLabel(d.all(), 'Not now'));
  expect(mockPhone.access).toBe('ask');
  expect(getSetting(db, 'onboarded')).toBe(true);
  expect(mockReplace).toHaveBeenCalledWith('/');
  await d.unmount();
});

it('what S-01 finished is still there at the next start: no S-01 again, and one single way to the library', async () => {
  const d = await open();
  await tap(byLabel(d.all(), 'Skip'));
  await tap(byLabel(d.all(), 'Not now'));
  await d.unmount();
  // The root asks this at every start (src/startup/firstRun.ts).
  expect(needsOnboarding(getSetting(db, 'onboarded'), '/')).toBe(false);
  expect(mockReplace.mock.calls).toEqual([['/']]);
  // A phone that never finished it is asked again.
  setSettings(db, { onboarded: false });
  expect(needsOnboarding(getSetting(db, 'onboarded'), '/')).toBe(true);
});

it('a swipe turns the page; the end of a scroll without a finger does not', async () => {
  const d = await open();
  await swipe(d.all(), 2);
  expect(byLabel(d.all(), 'Allow access')).toBeTruthy();
  const pager = d.all().find((n) => n.props.testID === 'pages')!;
  await act(async () => pager.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 360 } } }));
  expect(byLabel(d.all(), 'Allow access')).toBeTruthy();
  await d.unmount();
});

it('iPhone names AirPlay, not DLNA', async () => {
  mockIos = true;
  const d = await open();
  expect(words(d.all())).toContain('Works with Google Cast devices, AirPlay, and any TV or computer with a web browser.');
  await d.unmount();
});

describe.each([0, 1, 2])('page %i', (page) => {
  it.each(WINDOWS)('$width dp, text × $fontScale', async (w) => {
    mockWindow = { ...w, scale: 3 };
    const d = await open();
    if (page) await swipe(d.all(), page);
    checkRules(d.all());
    await d.unmount();
  });
});
