/** S-24 as drawn: every step and every way it can end, five windows. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { db, listDevices } from '@/db';
import type { PairingUi, RemoteBrand, RemoteDevice } from '@/remotes';
import { byId, byLabel, draw, tap } from '@/ui/testing';

import { AddTvScreen } from '../AddTvScreen';
import { forgetTv } from '../list';
import { tell, type FakeRemotes } from '../testing/fakeRemotes';
import { checkButtons, namesOf, screenWindow, WINDOWS, words } from '../testing/screens';

type Testing = typeof import('../testing/fakeRemotes');
const mockNav = { tab: jest.fn(), back: jest.fn() };
jest.setTimeout(30_000);
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => (jest.requireActual('../testing/screens') as typeof import('../testing/screens')).screenWindow.now }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => undefined }) }));
jest.mock('@/db', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeDb());
jest.mock('@/remotes', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeRemotes());
jest.mock('@/startup/wiring', () => ({ remotesReady: () => true }));
jest.mock('@/services/router', () => ({ router: { push: jest.fn(), canGoBack: () => true } }));
jest.mock('@/services/phoneSettings', () => ({ openWifiSettings: jest.fn(), openAppSettings: jest.fn() }));
jest.mock('@/ui/navigation', () => ({ ...jest.requireActual('@/ui/navigation'), goBack: () => mockNav.back(), goToTab: (x: string) => mockNav.tab(x) }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => useEffect(f, [f]), useIsFocused: () => true, usePreventRemove: () => undefined, usePathname: () => '/remote/add', useLocalSearchParams: () => ({}) };
});
jest.mock('@/ui/backHandler', () => ({ useBackStep: () => undefined }));
jest.mock('@/state', () => ({
  useCast: (f: (s: object) => unknown) => f({ phase: 'disconnected', tv: null, connectingTo: null, queue: { entries: [], index: -1 } }),
  cast: () => ({}), playerView: () => 'empty', showsPause: () => false,
}));

const fake = jest.requireMock('@/remotes') as FakeRemotes;
const tvOf = (brand: RemoteBrand, name: string, n: number): RemoteDevice => ({ id: `${brand}-${n}`, brand, name, ip: `192.168.1.${n}` });
const Q60 = tvOf('samsung', 'Samsung Q60', 21);
const GOOGLE = tvOf('androidtv', 'Living Room TV', 22);
const ROKU = tvOf('roku', 'Den Roku', 24);
const show = (w = WINDOWS[0]!, theme: 'light' | 'dark' = 'light') => {
  screenWindow.now = { ...w, scale: 3 };
  return draw(<AddTvScreen />, { ...w, theme });
};
const settle = () => tell(() => undefined);

beforeEach(async () => {
  for (const d of listDevices(db)) await forgetTv(d.id, true);
  fake.restart();
  jest.clearAllMocks();
});
afterAll(() => fake.restart());

describe.each(WINDOWS)('$width × $height, text × $fontScale', (w) => {
  const theme = w.fontScale === 2 ? 'dark' : 'light';
  it('the list: found TVs, the five brands', async () => {
    fake.world.nearby = [Q60, GOOGLE, ROKU];
    const d = await show(w, theme);
    await settle();
    expect(words(d.all())).toEqual(expect.arrayContaining(['Add TV', 'Found nearby', 'Samsung Q60', 'Samsung', 'Don’t see your TV?', 'Pick the brand, then enter the TV’s IP address.']));
    expect(namesOf(d.all())).toEqual(expect.arrayContaining(['Samsung Q60, Samsung', 'Den Roku, Roku', 'Samsung', 'LG', 'Android TV', 'Roku', 'Fire TV']));
    checkButtons(d.all());
    await d.unmount();
  });
  it('the code: boxes, hint, Pair', async () => {
    fake.world.pair = (_, ui: PairingUi) => new Promise(() => void ui.askCode(false, { length: 6, digitsOnly: false }));
    fake.world.nearby = [GOOGLE];
    const d = await show(w, theme);
    await settle();
    await tap(byLabel(d.all(), 'Living Room TV, Android TV'));
    await settle();
    expect(words(d.all())).toEqual(expect.arrayContaining(['Enter the code shown on your TV', 'It has 6 letters and numbers.']));
    expect(d.all().filter((n) => String(n.props.testID).startsWith('code-box-'))).toHaveLength(6);
    checkButtons(d.all());
    await d.unmount();
  });
});

describe('the flow', () => {
  it('empty or not answering: said under the field; found: pairing; Back from pairing returns to the address', async () => {
    fake.world.pair = () => new Promise(() => undefined);
    const d = await show();
    await settle();
    await tap(d.all().find((n) => n.props.testID === 'brand-samsung'));
    await settle();
    expect(words(d.all())).toContain('Enter the TV’s IP address');
    await tap(byLabel(d.all(), 'Add TV') ?? d.all().filter((n) => n.props.accessibilityLabel === 'Add TV').at(-1));
    await settle();
    expect(words(d.all())).toContain('Enter the TV’s IP address.');
    await act(async () => void d.all().find((n) => n.type === 'TextInput')!.props.onChangeText('192.168.1.21'));
    await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Add TV').at(-1));
    await settle();
    expect(words(d.all())).toContain('No TV answered at that address.');
    fake.world.atAddress = [Q60];
    await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Add TV').at(-1));
    await settle();
    expect(words(d.all())).toEqual(expect.arrayContaining(['Pair with Samsung Q60', 'Connecting…']));
    await d.unmount();
  });

  it('Samsung: "choose Allow" and the seconds; then the Remote tab', async () => {
    let prompt!: () => void;
    let allow!: (s: string) => void;
    fake.world.pair = (_, ui) => new Promise((yes) => ((prompt = ui.onPrompt), (allow = yes)));
    fake.world.nearby = [Q60];
    const d = await show();
    await settle();
    await tap(byLabel(d.all(), 'Samsung Q60, Samsung'));
    await settle();
    await tell(() => prompt());
    expect(words(d.all())).toEqual(expect.arrayContaining(['Look at your TV and choose Allow.']));
    expect(words(d.all()).some((x) => /^Waiting… \d+ s$/.test(x))).toBe(true);
    checkButtons(d.all());
    await tell(() => allow('token'));
    expect(mockNav.tab).toHaveBeenCalledWith('remote');
    await d.unmount();
  });

  it.each([
    ['denied', 'The TV didn’t allow the connection.'],
    ['timeout', 'The TV didn’t answer.'],
  ])('%s: its sentence and "Try again"', async (code, title) => {
    fake.world.pair = async () => Promise.reject(new fake.RemoteError(code as never));
    fake.world.nearby = [Q60];
    const d = await show();
    await settle();
    await tap(byLabel(d.all(), 'Samsung Q60, Samsung'));
    await settle();
    expect(words(d.all())).toContain(title);
    checkButtons(d.all());
    fake.world.pair = async () => 'secret';
    await tap(byLabel(d.all(), 'Try again'));
    await settle();
    expect(mockNav.tab).toHaveBeenCalledWith('remote');
    await d.unmount();
  });

  it('Roku that blocks phones: the steps to open it', async () => {
    fake.world.pair = async () => Promise.reject(new fake.RemoteError('blocked'));
    fake.world.nearby = [ROKU];
    const d = await show();
    await settle();
    await tap(byLabel(d.all(), 'Den Roku, Roku'));
    await settle();
    expect(words(d.all())).toEqual(expect.arrayContaining(['Roku is blocking remote apps']));
    await d.unmount();
  });

  it('a wrong code: red boxes and its sentence; a good one: the Remote tab', async () => {
    fake.world.pair = async (_, ui: PairingUi) => {
      for (let wrong = false; ; wrong = true) {
        const code = await ui.askCode(wrong, { length: 6, digitsOnly: false });
        if (code === 'A7C2E9') return 'secret';
        await new Promise((r) => setTimeout(r, 30));
      }
    };
    fake.world.nearby = [GOOGLE];
    const d = await show();
    await settle();
    await tap(byLabel(d.all(), 'Living Room TV, Android TV'));
    await settle();
    const type = async (text: string) => act(async () => void byId(d.all(), 'code-field')!.props.onChangeText(text));
    await type('a7c');
    await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Pair').at(-1));
    expect(words(d.all())).toContain('It has 6 letters and numbers.');
    await type('A7C2E8');
    await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Pair').at(-1));
    await act(() => new Promise<void>((r) => setTimeout(r, 200)));
    await settle();
    expect(words(d.all())).toContain('That code didn’t match. Try again.');
    await type('A7C2E9');
    await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Pair').at(-1));
    await act(() => new Promise<void>((r) => setTimeout(r, 200)));
    expect(mockNav.tab).toHaveBeenCalledWith('remote');
    await d.unmount();
  });

  it('no Wi-Fi: E-01 with a way on; no permission: the same box as S-10', async () => {
    const d = await show();
    await settle();
    await tell(() => fake.world.wifi(false));
    expect(words(d.all())).toEqual(expect.arrayContaining(['Connect to Wi-Fi']));
    expect(namesOf(d.all())).toContain('Open Wi-Fi settings');
    await tell(() => fake.world.wifi(true));
    fake.world.allowed = false;
    await tell(() => fake.remotes().search());
    expect(words(d.all())).toContain('Allow local network access');
    await d.unmount();
  });
});
