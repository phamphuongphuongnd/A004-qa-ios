/** S-26 and "Saved TVs" as drawn: five windows, light and dark; what a tap does. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { addRecent, db, forgetDevice, getSettings, listDevices, listRecents, rememberDevice, rememberRemote } from '@/db';
import type { MediaItem } from '@/media/types';
import type { TargetDevice } from '@/targets/types';
import { byLabel, draw, tap } from '@/ui/testing';

import { tell, type FakeRemotes } from '../../remote/testing/fakeRemotes';
import { checkButtons, namesOf, screenWindow, WINDOWS, words } from '../../remote/testing/screens';
import { PRIVACY_URL } from '../about';
import { ALL_LICENSES } from '../licenses';
import { LicensesScreen, PrivacyScreen } from '../PrivacyScreen';
import { SavedTvsScreen } from '../SavedTvsScreen';
import { SettingsScreen } from '../SettingsScreen';
import { TroubleshootingScreen } from '../TroubleshootingScreen';

type Testing = typeof import('../../remote/testing/fakeRemotes');
const mockPush = jest.fn();
const mockToast = jest.fn();
let mockParams: { open?: string } = {};
jest.setTimeout(30_000);
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => (jest.requireActual('../../remote/testing/screens') as typeof import('../../remote/testing/screens')).screenWindow.now,
}));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => undefined }) }));
jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.0.0' }));
jest.mock('@/db', () => (jest.requireActual('../../remote/testing/fakeRemotes') as Testing).fakeDb());
jest.mock('@/remotes', () => (jest.requireActual('../../remote/testing/fakeRemotes') as Testing).fakeRemotes());
jest.mock('@/startup/wiring', () => ({ remotesReady: () => true }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true } }));
jest.mock('@/ui/toasts', () => ({ ...jest.requireActual('@/ui/toasts'), showToast: (m: string) => mockToast(m) }));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/settings', useLocalSearchParams: () => mockParams }));
jest.mock('@/state', () => ({
  useCast: (f: (s: object) => unknown) => f({ phase: 'disconnected', tv: null, connectingTo: null, queue: { entries: [], index: -1 } }),
  cast: () => ({}), playerView: () => 'empty', showsPause: () => false,
}));

const fake = jest.requireMock('@/remotes') as FakeRemotes;
const LIVING = { kind: 'cast', id: 'c', name: 'Living Room TV', ip: '192.168.1.30' } as TargetDevice;
const later = () => act(() => new Promise<void>((r) => setTimeout(r, 700)));
const SCREENS = { settings: SettingsScreen, tvs: SavedTvsScreen, trouble: TroubleshootingScreen, privacy: PrivacyScreen, licenses: LicensesScreen };
const show = (what: keyof typeof SCREENS, w = WINDOWS[0]!) => {
  screenWindow.now = { ...w, scale: 3 };
  const What = SCREENS[what];
  return draw(<What />, { ...w, theme: w.fontScale === 2 ? 'dark' : 'light' });
};
beforeEach(() => {
  for (const d of listDevices(db)) forgetDevice(db, d.id);
  fake.restart();
  jest.clearAllMocks();
});
afterAll(() => fake.restart());

describe.each(WINDOWS)('$width × $height, text × $fontScale', (w) => {
  it('Settings: every row of product.md, with its value', async () => {
    rememberDevice(db, [LIVING], Date.now());
    const d = await show('settings', w);
    expect(namesOf(d.all())).toEqual([
      'Photo quality, Standard', 'Default time per photo, 5 s', 'Warn about formats', 'Volume buttons control TV', 'Vibrate on tap', 'Saved TVs, 1 TV', 'Test my TV',
      'Theme, System', 'Troubleshooting', 'Screen mirroring', 'Privacy & about', 'Clear recent',
    ]);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Casting', 'Remote', 'TVs', 'Look', 'Help', 'About', 'Version 1.0.0']));
    checkButtons(d.all());
    await d.unmount();
  });
  it('Saved TVs: one, and none', async () => {
    const none = await show('tvs', w);
    expect(words(none.all())).toEqual(expect.arrayContaining(['Saved TVs', 'No saved TVs yet', 'TVs you cast to show up here.']));
    await none.unmount();
    rememberDevice(db, [LIVING], Date.now());
    const d = await show('tvs', w);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Living Room TV', 'Google Cast · Last used today']));
    checkButtons(d.all());
    await d.unmount();
  });
});

describe.each(WINDOWS)('help and about, $width × $height, text × $fontScale', (w) => {
  it('Troubleshooting: the first one open, with its steps and "Test my TV"', async () => {
    const d = await show('trouble', w);
    expect(words(d.all())).toEqual(expect.arrayContaining(['My TV doesn’t show up', '1', 'Check that the TV is on and awake.', '4', 'Can I use Google Drive files?']));
    expect(namesOf(d.all()).filter((n) => n === 'Test my TV')).toHaveLength(1);
    checkButtons(d.all());
    await d.unmount();
  });
  it('Privacy & about: the promises, the version; no "Privacy policy" before its page exists', async () => {
    const d = await show('privacy', w);
    expect(words(d.all())).toEqual(expect.arrayContaining(['TVBeam', 'Version 1.0.0', 'Your files stay on your network', 'No ads.', 'We don’t collect any data.', 'Open-source licenses']));
    expect(words(d.all()).includes('Privacy policy')).toBe(!!PRIVACY_URL);
    checkButtons(d.all());
    await d.unmount();
  });
});

it('Troubleshooting: one at a time; an error opens its own', async () => {
  const d = await show('trouble');
  const open = () => d.all().filter((n) => n.props.accessibilityState?.expanded).map((n) => n.props.accessibilityLabel as string);
  expect(open()).toEqual(['My TV doesn’t show up']);
  await tap(byLabel(d.all(), 'No sound'));
  expect(open()).toEqual(['No sound']);
  await tap(byLabel(d.all(), 'Test my TV'));
  expect(mockPush).toHaveBeenCalledWith('/test-tv');
  await tap(byLabel(d.all(), 'No sound'));
  expect(open()).toEqual([]);
  await d.unmount();
  mockParams = { open: 'remote' };
  const e = await show('trouble');
  expect(words(e.all())).toContain('On Roku, turn on Control by mobile apps.');
  await e.unmount();
  mockParams = {};
});

it('licences: the page opens and starts with the libraries', async () => {
  const p = await show('privacy');
  await tap(byLabel(p.all(), 'Open-source licenses'));
  expect(mockPush).toHaveBeenCalledWith('/settings/licenses');
  await p.unmount();
  const d = await show('licenses');
  expect(words(d.all())).toEqual(expect.arrayContaining([ALL_LICENSES[0]!.name, ALL_LICENSES[0]!.license]));
  checkButtons(d.all());
  await d.unmount();
});

describe('Settings, tapped', () => {
  it('the sheets: choose, it closes, the row shows it', async () => {
    const d = await show('settings');
    for (const [row, choice, after] of [
      ['Photo quality, Standard', 'High, Fits a 4K TV. Uses more Wi-Fi.', 'Photo quality, High'],
      ['Default time per photo, 5 s', '10 s', 'Default time per photo, 10 s'],
      ['Theme, System', 'Dark', 'Theme, Dark'],
    ] as const) {
      await tap(byLabel(d.all(), row));
      await later();
      checkButtons(d.all());
      await tap(byLabel(d.all(), choice));
      await later();
      await tell(() => undefined);
      expect(byLabel(d.all(), choice)).toBeUndefined();
      expect(byLabel(d.all(), after)).toBeDefined();
    }
    expect(getSettings(db)).toMatchObject({ photoQuality: 'high', photoSeconds: 10, theme: 'dark' });
    await d.unmount();
  });

  it('switches and links', async () => {
    const d = await show('settings');
    const isOn = () => byLabel(d.all(), 'Vibrate on tap')!.props.accessibilityState.checked as boolean;
    const before = isOn();
    await tap(byLabel(d.all(), 'Vibrate on tap'));
    await tell(() => undefined);
    expect(isOn()).toBe(!before);
    for (const n of ['Saved TVs, 0 TVs', 'Test my TV', 'Troubleshooting', 'Screen mirroring', 'Privacy & about']) await tap(byLabel(d.all(), n));
    expect(mockPush.mock.calls.flat()).toEqual(['/settings/tvs', '/test-tv', '/troubleshooting', '/mirroring', '/privacy']);
    await d.unmount();
  });

  it('"Clear recent" asks first', async () => {
    addRecent(db, { key: 'a', kind: 'photo', source: 'library', uri: 'a', name: 'a' } as MediaItem, null, 1);
    const d = await show('settings');
    await tap(byLabel(d.all(), 'Clear recent'));
    expect(words(d.all())).toEqual(expect.arrayContaining(['Clear recent?', 'The list of things you cast is cleared. Your files stay where they are.']));
    await tap(byLabel(d.all(), 'Clear'));
    expect([listRecents(db), mockToast.mock.calls]).toEqual([[], [['Removed']]]);
    await d.unmount();
  });
});

it('Saved TVs: rename, test, forget', async () => {
  const { id } = rememberDevice(db, [LIVING], Date.now());
  rememberRemote(db, { id: 'g', brand: 'androidtv', name: 'Living Room TV', ip: '192.168.1.30' }, Date.now());
  const d = await show('tvs');
  const menu = async (item: string, name = 'Living Room TV') => {
    await tap(byLabel(d.all(), `More for ${name}`));
    await later();
    checkButtons(d.all());
    await tap(byLabel(d.all(), item));
    await later();
  };
  await menu('Test my TV');
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/test-tv', params: { tv: id } });

  await menu('Rename');
  const type = (text: string) => act(async () => void d.all().find((n) => n.type === 'TextInput')!.props.onChangeText(text));
  await type('  ');
  await tap(byLabel(d.all(), 'Rename'));
  expect(words(d.all())).toContain('Enter a name.');
  await type('Big one');
  await tap(byLabel(d.all(), 'Rename'));
  await tell(() => undefined);
  expect(words(d.all())).toContain('Big one');

  await menu('Forget this TV', 'Big one');
  expect(words(d.all())).toEqual(expect.arrayContaining(['Forget “Big one”?', 'TVBeam will remove it from this list. Nothing on the TV changes. Its remote is removed too.']));
  await tap(byLabel(d.all(), 'Forget'));
  await tell(() => undefined);
  expect(listDevices(db)).toEqual([]);
  expect(words(d.all())).toContain('No saved TVs yet');
  await d.unmount();
});
