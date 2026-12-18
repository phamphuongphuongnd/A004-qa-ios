/** S-23 as drawn: three makers, every state, five windows, light and dark. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { db, listDevices, setSettings } from '@/db';
import type { RemoteBrand, RemoteDevice, RemoteFeatures } from '@/remotes';
import { byId, byLabel, draw, flat, tap } from '@/ui/testing';

import { fitRemote, PAD } from '../fit';
import { forgetTv } from '../list';
import { RemoteScreen } from '../RemoteScreen';
import { tell, type FakeRemotes } from '../testing/fakeRemotes';
import { checkButtons, namesOf, screenWindow, WINDOWS, words } from '../testing/screens';
import { usualFeatures } from '../view';

type Testing = typeof import('../testing/fakeRemotes');
const mockPush = jest.fn();
const mockWifi = jest.fn();
let mockReady = true;
jest.setTimeout(30_000);
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => (jest.requireActual('../testing/screens') as typeof import('../testing/screens')).screenWindow.now }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => undefined }) }));
jest.mock('@/db', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeDb());
jest.mock('@/remotes', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeRemotes());
jest.mock('@/startup/wiring', () => ({ remotesReady: () => mockReady }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true } }));
jest.mock('@/services/phoneSettings', () => ({ openWifiSettings: () => mockWifi() }));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/remote' }));
jest.mock('expo-haptics', () => ({ AndroidHaptics: {}, ImpactFeedbackStyle: {}, performAndroidHapticsAsync: async () => undefined, impactAsync: async () => undefined }));
jest.mock('@/state', () => ({
  useCast: (f: (s: object) => unknown) => f({ phase: 'disconnected', tv: null, connectingTo: null, queue: { entries: [], index: -1 } }),
  cast: () => ({}), playerView: () => 'empty', showsPause: () => false,
}));

const fake = jest.requireMock('@/remotes') as FakeRemotes;
const tvOf = (brand: RemoteBrand, name: string, n: number): RemoteDevice => ({ id: `${brand}-${n}`, brand, name, ip: `192.168.1.${n}` });
const SAMSUNG = tvOf('samsung', 'Bedroom Samsung', 11);
const ROKU = tvOf('roku', 'Den Roku', 12);
const FIRE = tvOf('firetv', 'Kitchen Fire TV', 13);
const ending = (code: string) => async () => Promise.reject(new fake.RemoteError(code as never));
const show = (w = WINDOWS[0]!, theme: 'light' | 'dark' = 'light') => {
  screenWindow.now = { ...w, scale: 3 };
  return draw(<RemoteScreen />, { ...w, theme });
};
const pairWith = (d: RemoteDevice) => tell(() => fake.remotes().pair(d));

beforeEach(async () => {
  for (const d of listDevices(db)) await forgetTv(d.id, true);
  fake.restart();
  fake.world.connect = async (d) => usualFeatures(d.brand);
  setSettings(db, { powerNoteShown: false });
  mockReady = true;
  jest.clearAllMocks();
});
afterAll(() => fake.restart());

it('Q3c-03: a phone keeps the buttons at the bottom, under the thumb; a tablet upright has them in the middle', async () => {
  await pairWith(FIRE);
  const placeOf = async (w: (typeof WINDOWS)[number]) => {
    const d = await show(w);
    await tell(() => undefined);
    const place = flat(byId(d.all(), 'remote-keys')!.props.style).justifyContent;
    await d.unmount();
    return place;
  };
  expect(await placeOf({ width: 360, height: 800, fontScale: 1 })).toBe('flex-end');
  expect(await placeOf({ width: 800, height: 1280, fontScale: 1 })).toBe('center');
});

const ALWAYS = ['Up', 'Down', 'Left', 'Right', 'OK', 'Back', 'Home', 'Menu', 'Rewind', 'Play or pause', 'Fast forward'];
const VOLUME = ['Volume up', 'Volume down', 'Mute'];
const TOOLS = ['Touchpad', 'Keyboard', 'Apps', 'Numbers'];

describe.each([
  [SAMSUNG, [...ALWAYS, ...VOLUME, 'Power', 'Channel up', 'Channel down', ...TOOLS], []],
  [ROKU, [...ALWAYS, 'Touchpad', 'Keyboard', 'Apps'], [...VOLUME, 'Power', 'Channel up', 'Channel down', 'Numbers']],
  [FIRE, [...ALWAYS, ...VOLUME, 'Power', 'Touchpad'], ['Channel up', 'Channel down', 'Keyboard', 'Apps', 'Numbers']],
])('$name', (device, has, hasNot) => {
  it.each(WINDOWS)('$width × $height, text × $fontScale', async (w) => {
    await pairWith(device);
    const d = await show(w, w.fontScale === 2 ? 'dark' : 'light');
    await tell(() => undefined);
    const names = namesOf(d.all());
    expect(names).toEqual(expect.arrayContaining(has));
    expect(names.filter((n) => hasNot.includes(n))).toEqual([]);
    expect(names[0]).toBe(`${device.name}, Connected, Your remotes`);
    checkButtons(d.all());
    expect(words(d.all())).toEqual(expect.arrayContaining([device.name, 'Connected', 'Beta', 'We haven’t tested this brand on a real TV yet. Some buttons may not work.']));
    await d.unmount();
  });
});

// What the app's own code finds out from these two: see androidtv/connection.ts and lg/connection.ts.
const NO_TUNER = ['Channel up', 'Channel down', 'Numbers'];
const GOOGLE = tvOf('androidtv', 'Living Room TV', 14);
const LG = tvOf('lg', 'LG OLED', 15);
const noTuner = (brand: RemoteBrand) => new Set([...usualFeatures(brand).keys].filter((k) => !/^(num|channel)/.test(k)));
describe.each([
  ['Android TV, a TV set', GOOGLE, {}, [...ALWAYS, ...VOLUME, 'Power', 'Channel up', 'Channel down', ...TOOLS], []],
  ['Android TV, a box without text and apps', GOOGLE, { keys: noTuner('androidtv'), text: 'none', apps: 'none' }, [...ALWAYS, ...VOLUME, 'Power', 'Touchpad'], [...NO_TUNER, 'Keyboard', 'Apps']],
  ['LG with a tuner', LG, { text: 'confirmed', apps: 'list' }, [...ALWAYS, ...VOLUME, 'Power', 'Channel up', 'Channel down', ...TOOLS], []],
  ['LG without one', LG, { keys: noTuner('lg'), text: 'confirmed', apps: 'list' }, [...ALWAYS, ...VOLUME, 'Power', 'Touchpad', 'Keyboard', 'Apps'], NO_TUNER],
] as [string, RemoteDevice, Partial<RemoteFeatures>, string[], string[]][])('%s', (_, device, more, has, hasNot) => {
  it.each(WINDOWS)('$width × $height, text × $fontScale', async (w) => {
    fake.world.connect = async (d) => ({ ...usualFeatures(d.brand), ...more });
    await pairWith(device);
    const d = await show(w, w.fontScale === 2 ? 'dark' : 'light');
    await tell(() => undefined);
    const names = namesOf(d.all());
    expect(names[0]).toBe(`${device.name}, Connected, Your remotes`);
    expect(names).toEqual(expect.arrayContaining(has));
    expect(names.filter((n) => hasNot.includes(n))).toEqual([]);
    checkButtons(d.all());
    await d.unmount();
  });
});
it('LG tells its own apps: "Apps on this TV"', async () => {
  fake.world.connect = async (d) => ({ ...usualFeatures(d.brand), apps: 'list' });
  fake.world.apps = [{ id: 'tv', name: 'Live TV' }];
  await pairWith(LG);
  const d = await show();
  await tell(() => undefined);
  await tap(byLabel(d.all(), 'Apps'));
  await act(() => new Promise<void>((r) => setTimeout(r, 700)));
  expect(words(d.all())).toEqual(expect.arrayContaining(['Apps on this TV', 'Live TV', 'L']));
  await d.unmount();
});

describe('room for the buttons', () => {
  // 360 × 800: status bar 30, header 60, tabs 64, gesture bar 20; Beta note 70, tools 74; 16 under the last key, 12 over the D-pad.
  const room = (height: number, note: boolean, more = 0) => height - 30 - 60 - 64 - 20 - (note ? 70 : 0) - 74 - 16 - 12 - more;
  const at = (r: number, fontScale = 1, rows: 1 | 2 = 2) => fitRemote({ room: r, fontScale, rows, media: true });

  it('360 × 800 shows all of them at once, with the note and the tabs; the media keys are not under the tab bar', () => {
    for (const note of [true, false]) {
      const f = at(room(800, note));
      expect(f.fits).toBe(true);
      expect(f.pad + f.keyHeight * 2 + 8 + 48 + f.gap * 3).toBeLessThanOrEqual(room(800, note));
      expect(f.pad).toBeGreaterThanOrEqual(PAD.min);
    }
    expect(at(room(800, false))).toMatchObject({ pad: PAD.max, gap: 18 });
    // Three buttons at the bottom of the phone in place of the gesture bar.
    expect(at(room(800, true, 28)).fits).toBe(true);
  });
  it('where they cannot fit the page scrolls, the buttons never get small', () => {
    for (const f of [at(room(640, true)), at(room(800, true, 130), 2), at(0)]) expect(f).toMatchObject({ fits: false, pad: PAD.min });
    expect(at(room(800, true), 2).keyHeight).toBe(76);
    expect(at(room(640, false), 1, 1).pad).toBeGreaterThan(PAD.min);
  });
  it('scrolling is off when there is nothing to scroll', async () => {
    await pairWith(SAMSUNG);
    for (const [w, on] of [[WINDOWS[0]!, false], [WINDOWS[2]!, true], [WINDOWS[4]!, true]] as const) {
      const d = await show(w);
      expect(byId(d.all(), 'remote-scroll')!.props.scrollEnabled).toBe(on);
      await d.unmount();
    }
  });
});

describe('states', () => {
  it('nothing paired', async () => {
    const d = await show();
    expect(words(d.all())).toEqual(expect.arrayContaining(['Remote', 'Control your TV from here', 'Works with Samsung, LG, Android TV, Google TV, Roku and Fire TV.']));
    checkButtons(d.all());
    await tap(byLabel(d.all(), 'Add TV'));
    expect(mockPush).toHaveBeenCalledWith('/remote/add');
    await d.unmount();
  });

  it('the native part is missing: says so instead of crashing', async () => {
    mockReady = false;
    const d = await show();
    expect(words(d.all())).toContain('Something went wrong');
    await d.unmount();
  });

  it('connecting: buttons dimmed and "Connecting…"; then bright', async () => {
    let answer!: () => void;
    fake.world.connect = (d) => new Promise((yes) => (answer = () => yes(usualFeatures(d.brand))));
    await pairWith(SAMSUNG);
    const d = await show();
    await tell(() => undefined);
    const dim = () => d.all().filter((n) => flat(n.props.style).opacity === 0.45).length;
    expect([namesOf(d.all())[0], dim()]).toEqual(['Bedroom Samsung, Connecting…, Your remotes', 3]);
    await tell(() => answer());
    expect([namesOf(d.all())[0], dim()]).toEqual(['Bedroom Samsung, Connected, Your remotes', 0]);
    await d.unmount();
  });

  it('off: three ways on, "Turn on TV" only where it can work; turning on; it did not', async () => {
    fake.world.connect = ending('unreachable');
    await pairWith(SAMSUNG);
    const d = await show();
    await tell(() => undefined);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Can’t reach Bedroom Samsung', 'Check that it’s on and on the same Wi-Fi.']));
    expect(namesOf(d.all()).slice(1)).toEqual(['Try again', 'Choose another TV']);
    await d.unmount();

    fake.restart();
    fake.world.macs = ['aa'];
    fake.world.connect = ending('unreachable');
    const e = await show();
    await tell(() => undefined);
    expect(namesOf(e.all()).slice(1)).toEqual(['Try again', 'Turn on TV', 'Choose another TV']);
    expect(words(e.all())).toContain('Some TVs can’t be turned on over Wi-Fi.');
    checkButtons(e.all());
    await tap(byLabel(e.all(), 'Turn on TV'));
    await tell(() => undefined);
    expect([words(e.all()).includes('Turning on…'), fake.world.woken]).toEqual([true, 1]);
    await e.unmount();
  });

  it('no Wi-Fi, to be paired again, blocked', async () => {
    await pairWith(ROKU);
    const d = await show();
    await tell(() => fake.world.wifi(false));
    expect(words(d.all())).toEqual(expect.arrayContaining(['Connect to Wi-Fi', 'Your phone and TV need to be on the same Wi-Fi.']));
    await tap(byLabel(d.all(), 'Open Wi-Fi settings'));
    expect(mockWifi).toHaveBeenCalled();
    fake.world.connect = ending('notPaired');
    await tell(() => fake.world.wifi(true));
    expect(words(d.all())).toContain('Den Roku needs to be paired again.');
    await tap(byLabel(d.all(), 'Pair'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/remote/add', params: { tv: listDevices(db)[0]!.id } });
    await d.unmount();

    fake.restart();
    fake.world.connect = ending('blocked');
    const e = await show();
    await tell(() => undefined);
    expect(words(e.all())).toContain('Roku is blocking remote apps');
    fake.world.connect = async () => usualFeatures('roku');
    await tap(byLabel(e.all(), 'Try again'));
    await tell(() => undefined);
    expect(namesOf(e.all())[0]).toBe('Den Roku, Connected, Your remotes');
    await e.unmount();
  });
});

describe('what is tapped', () => {
  const start = async (device = SAMSUNG) => {
    await pairWith(device);
    const d = await show();
    await tell(() => undefined);
    return d;
  };
  const later = () => act(() => new Promise<void>((r) => setTimeout(r, 700)));

  it('the Beta note goes, Touchpad and Buttons change places', async () => {
    const d = await start();
    await tap(byLabel(d.all(), 'Hide this note'));
    await tell(() => undefined);
    expect(byLabel(d.all(), 'Hide this note')).toBeUndefined();
    await tap(byLabel(d.all(), 'Touchpad'));
    await tell(() => undefined);
    expect([!!byId(d.all(), 'dpad'), !!byId(d.all(), 'touchpad')]).toEqual([false, true]);
    expect(words(d.all())).toEqual(expect.arrayContaining(['Swipe to move', 'Tap for OK', 'Buttons']));
    checkButtons(d.all());
    await tap(byLabel(d.all(), 'Buttons'));
    await tell(() => undefined);
    expect(!!byId(d.all(), 'dpad')).toBe(true);
    await d.unmount();
  });

  it('a click of the screen reader reaches the TV', async () => {
    const d = await start();
    for (const n of ['Up', 'OK', 'Volume up', 'Play or pause']) await tap(byLabel(d.all(), n));
    expect(fake.world.heard).toEqual(['up', 'ok', 'volumeUp', 'playPause']);
    await d.unmount();
  });

  it('"Keyboard": types, sends, says when no text box is open', async () => {
    const d = await start();
    await tap(byLabel(d.all(), 'Keyboard'));
    await later();
    checkButtons(d.all());
    const field = () => d.all().find((n) => n.type === 'TextInput')!;
    await act(async () => void field().props.onChangeText('Frozen'));
    fake.world.text = 'noTextBox';
    await tap(byLabel(d.all(), 'Send'));
    await tell(() => undefined);
    expect(words(d.all())).toContain('No text box is open on the TV. Open one, then send again.');
    fake.world.text = 'sent';
    await tap(byLabel(d.all(), 'Send'));
    await tap(byLabel(d.all(), 'Delete'));
    await tap(byLabel(d.all(), 'Enter'));
    await tell(() => undefined);
    expect([fake.world.heard, field().props.value]).toEqual([['text:Frozen', 'text:Frozen', 'delete', 'enter'], '']);
    await d.unmount();
  });

  it('"Apps": letters in place of logos, the sheet goes when the app opens', async () => {
    fake.world.apps = ['YouTube', 'Netflix'].map((name) => ({ id: name, name }));
    const d = await start();
    await tap(byLabel(d.all(), 'Apps'));
    await later();
    expect(words(d.all())).toEqual(expect.arrayContaining(['Open an app', 'Popular apps. Some may not be on this TV.', 'Y', 'YouTube', 'N', 'Netflix']));
    checkButtons(d.all());
    await tap(byLabel(d.all(), 'Netflix'));
    await later();
    expect(fake.world.heard).toEqual(['app:Netflix']);
    expect(byLabel(d.all(), 'Netflix')).toBeUndefined();
    await d.unmount();
  });

  it('"Numbers"', async () => {
    const d = await start();
    await tap(byLabel(d.all(), 'Numbers'));
    await later();
    checkButtons(d.all());
    for (const n of ['1', '0', '5']) await tap(byLabel(d.all(), n));
    expect(words(d.all())).toContain('105');
    await tap(byLabel(d.all(), 'Enter'));
    await tell(() => undefined);
    expect(fake.world.heard).toEqual(['num1', 'num0', 'num5', 'ok']);
    await d.unmount();
  });

  it('"Your remotes": change, rename, forget, add', async () => {
    await pairWith(ROKU);
    const d = await start();
    const open = async () => {
      await tap(d.all().find((n) => n.props.testID === 'remote-name'));
      await later();
    };
    await open();
    expect(namesOf(d.all())).toEqual(expect.arrayContaining(['Bedroom Samsung, Samsung, Connected', 'Den Roku, Roku', 'More for Den Roku', 'Add TV']));
    checkButtons(d.all());
    await tap(byLabel(d.all(), 'Den Roku, Roku'));
    await later();
    await tell(() => undefined);
    expect(words(d.all())).toContain('Den Roku');
    expect(namesOf(d.all())[0]).toBe('Den Roku, Connected, Your remotes');

    await open();
    await tap(byLabel(d.all(), 'More for Den Roku'));
    await later();
    await tap(byLabel(d.all(), 'Rename'));
    await later();
    await act(async () => void d.all().find((n) => n.type === 'TextInput')!.props.onChangeText('Den'));
    await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Rename').at(-1));
    await tell(() => undefined);
    expect(namesOf(d.all())[0]).toBe('Den, Connected, Your remotes');

    await open();
    await tap(byLabel(d.all(), 'More for Den'));
    await later();
    await tap(byLabel(d.all(), 'Forget'));
    await later();
    expect(words(d.all())).toEqual(expect.arrayContaining(['Forget “Den”?', 'TVBeam will stop controlling this TV.']));
    await tap(d.all().filter((n) => n.props.accessibilityLabel === 'Forget').at(-1));
    await tell(() => undefined);
    expect(namesOf(d.all())[0]).toBe('Bedroom Samsung, Connected, Your remotes');
    await d.unmount();
  });
});
