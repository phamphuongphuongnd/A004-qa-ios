/** S-10 with the real cast controller and database; TVs, Wi-Fi and the phone's permission are played by the test. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

import { db, getSetting, listDevices, rememberDevice, setSettings } from '@/db';
import { noHost, noMedia, noMusic, noServer } from '@/startup/spares';
import { cast, initCast, systemClock } from '@/state';
import type { Availability, TargetDevice, TargetKind, TargetSession, TargetState } from '@/targets/types';
import { byLabel, draw, flat, nodesOf, tap, textOf, type Node } from '@/ui/testing';
import { HIT } from '@/ui/tokens';
import { toasts } from '@/ui/toasts';
import { closeTvPicker, openTvPicker } from '@/ui/tvPicker';

import { tvSearch } from '../devices';
import { TvPicker } from '../TvPicker';

let mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
let mockIos = false;
jest.mock('@/ui/platform', () => ({ get IS_IOS() { return mockIos; }, get IS_ANDROID() { return !mockIos; } }));
const mockPush = jest.fn();
jest.mock('@/services/router', () => ({ router: { push: (to: string) => mockPush(to) } }));
jest.mock('expo-router', () => ({ router: { push: (to: string) => mockPush(to) }, useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/' }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
const mockIntent = jest.fn(async (_: string) => undefined);
jest.mock('expo-intent-launcher', () => ({ ActivityAction: { WIFI_SETTINGS: 'wifi' }, startActivityAsync: (a: string) => mockIntent(a) }));
jest.mock('@/db', () => {
  const { makeTestDb } = jest.requireActual('@/db/testing/testDb') as typeof import('@/db/testing/testDb');
  return { db: makeTestDb(), ...jest.requireActual('@/db/repos/devices'), ...jest.requireActual('@/db/repos/settings'), useLive: (jest.requireActual('@/db/useLive') as typeof import('@/db/useLive')).useLive };
});
jest.mock('@/net', () => ({
  lanNetwork: () => ({ ssdpAvailable: mockAir.ssdp, wifi: async () => mockAir.wifi, onWifiChange: () => () => undefined }),
}));

const mockAir = {
  ssdp: true,
  wifi: { connected: true } as { connected: boolean; open?: boolean },
  tvs: [] as TargetDevice[],
  can: { cast: 'ready', dlna: 'ready' } as Record<string, Availability>,
  connect: (async () => Promise.reject(new Error('no test said so'))) as (d: TargetDevice, s: AbortSignal) => Promise<TargetSession>,
  probe: null as TargetDevice | null,
};
const mockProvider = (kind: TargetKind) => ({
  kind,
  availability: async () => mockAir.can[kind],
  discover: (onFound: (d: TargetDevice) => void, signal: AbortSignal) => {
    mockAir.tvs.filter((d) => d.kind === kind).forEach(onFound);
    return new Promise<void>((r) => signal.addEventListener('abort', () => r()));
  },
  probe: async () => mockAir.probe,
  connect: (d: TargetDevice, s: AbortSignal) => mockAir.connect(d, s),
});
jest.mock('@/targets/cast', () => ({ get castProvider() { return mockProvider('cast'); } }));
jest.mock('@/targets/dlna', () => ({ get dlnaProvider() { return mockProvider('dlna'); } }));

const KITCHEN: TargetDevice = { kind: 'cast', id: 'k', name: 'Kitchen TV', ip: '192.168.1.30' };
const KITCHEN_DLNA: TargetDevice = { ...KITCHEN, kind: 'dlna', id: 'uuid:k' };
const BEDROOM: TargetDevice = { kind: 'cast', id: 'b', name: 'Bedroom Samsung', ip: '192.168.1.31' };

function session(device: TargetDevice): TargetSession {
  const state: TargetState = { connection: 'connected', player: 'idle', positionMs: 0, at: 0 };
  const ok = async () => undefined;
  return {
    device, capabilities: { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'none', rotateVideo: false },
    getState: () => state, subscribe: () => () => undefined, load: ok, play: ok, pause: ok, seek: ok, stop: ok, setVolume: ok, setMuted: ok, end: ok,
  };
}
const answers = () => void (mockAir.connect = async (d) => session(d));

let d: Awaited<ReturnType<typeof draw>>;
const settle = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async () => {
  await act(async () => openTvPicker());
  await settle(400);
};
const sheetOpen = () => !!byLabel(d.all(), 'Close');
const words = () => d.all().map(textOf).join('\n');
/** A button by its own words: a row's label also has its second line. */
const button = (name: string) => d.all().filter((n) => typeof n.props.onClick === 'function').find((n) => ((n.props.accessibilityLabel as string) ?? '').split(',')[0] === name);
const press = async (name: string) => {
  await tap(button(name) ?? byLabel(d.all(), name));
  await settle(500);
};

beforeAll(() => {
  jest.useFakeTimers();
  const providers = { cast: mockProvider('cast'), dlna: mockProvider('dlna') };
  initCast({ db, clock: systemClock, random: () => 0.5, providers, server: { ...noServer, start: async () => ({ ip: '1', baseUrl: 'http://1' }) as never }, host: noHost, media: noMedia, music: noMusic, network: { wifi: async () => ({ connected: true }), onWifiChange: () => () => undefined } });
});
beforeEach(async () => {
  mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
  Object.assign(mockAir, { wifi: { connected: true }, tvs: [], can: { cast: 'ready', dlna: 'ready' }, probe: null });
  answers();
  mockPush.mockClear();
  mockIntent.mockClear();
  db.run('delete from devices' as never);
  setSettings(db, { notificationsAsked: true, publicWifiNoted: false, localNetworkAsked: true });
  d = await draw(<TvPicker />);
});
afterEach(async () => {
  await act(async () => void cast().stopCasting());
  await settle(3000);
  await d.unmount();
  closeTvPicker();
  tvSearch().close();
});

describe('what it shows', () => {
  it('searching → found → a tap connects and the sheet goes', async () => {
    mockAir.tvs = [KITCHEN, KITCHEN_DLNA];
    await open();
    expect(words()).toContain('Looking for TVs…');
    expect(words()).toContain('Cast + DLNA');
    expect(words()).not.toContain('Your TVs');
    await press('Kitchen TV');
    expect(cast().getSnapshot()).toMatchObject({ phase: 'connected', tv: { name: 'Kitchen TV' } });
    expect(sheetOpen()).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();
    await open();
    expect(byLabel(d.all(), 'Kitchen TV, Connected · Google Cast')).toBeTruthy();
    expect(button('Kitchen TV')).toBeUndefined(); // once, not again in the list
    await press('Disconnect');
    expect(cast().getSnapshot().phase).toBe('disconnected');
    expect(words()).toContain('Your TVs');
  });

  it('nobody answers in 10 s: "No TVs found" with the three ways on', async () => {
    await open();
    expect(words()).not.toContain('No TVs found');
    await settle(10_500);
    expect(words()).toContain('No TVs found');
    expect(['Search again', 'Use a web browser', 'Enter IP address'].map((b) => d.all().filter((n) => n.props.onClick && n.props.accessibilityLabel === b).length >= 1)).toEqual([true, true, true]);
    await press('Use a web browser');
    expect(mockPush).toHaveBeenCalledWith('/browser');
  });

  it('a remembered TV that does not answer is dim, not missing, and can still be tapped', async () => {
    rememberDevice(db, [BEDROOM], 1);
    await open();
    expect(words()).not.toContain('Not found right now');
    await settle(10_500);
    expect(words()).toContain('Not found right now');
    await press('Bedroom Samsung');
    expect(cast().getSnapshot().tv?.name).toBe('Bedroom Samsung');
  });

  it('no Wi-Fi: its own screen, and the button opens the settings', async () => {
    mockAir.wifi = { connected: false };
    await open();
    expect(words()).not.toContain('No TVs found');
    await press('Open Wi-Fi settings');
    expect(mockIntent).toHaveBeenCalledWith('wifi');
  });

  it('local network refused: the reason and "Open settings"', async () => {
    const spy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockAir.can = { cast: 'needsPermission', dlna: 'needsPermission' };
    await open();
    expect(words()).not.toContain('No TVs found');
    await press('Open settings');
    expect(spy).toHaveBeenCalled();
  });
});

describe('connecting', () => {
  it('"Connecting…" with Cancel; what comes later is hung up', async () => {
    mockAir.tvs = [KITCHEN];
    let late: (s: TargetSession) => void = () => undefined;
    mockAir.connect = () => new Promise((r) => (late = r));
    await open();
    await press('Kitchen TV');
    expect(words()).toContain('Connecting…');
    await press('Cancel');
    expect(cast().getSnapshot().phase).toBe('disconnected');
    const s = session(KITCHEN);
    const end = jest.spyOn(s, 'end');
    await act(async () => late(s));
    await settle(10);
    expect(end).toHaveBeenCalled();
    expect(words()).not.toContain('Connecting…');
  });

  it('refused: says which TV, "Try again" works, "Cancel" takes the message away', async () => {
    mockAir.tvs = [KITCHEN];
    mockAir.connect = async () => Promise.reject(new Error('no'));
    await open();
    await press('Kitchen TV');
    expect(words()).toContain('Couldn’t connect to Kitchen TV');
    await press('Cancel');
    expect(words()).not.toContain('Couldn’t connect');
    await press('Kitchen TV');
    answers();
    await press('Try again');
    expect(cast().getSnapshot().phase).toBe('connected');
  });

  it('closed meanwhile: it goes on, and a failure is said in a toast', async () => {
    mockAir.tvs = [KITCHEN];
    let no: (e: Error) => void = () => undefined;
    mockAir.connect = () => new Promise((_, r) => (no = r));
    await open();
    await press('Kitchen TV');
    await press('Close');
    expect(sheetOpen()).toBe(false);
    expect(cast().getSnapshot().phase).toBe('connecting');
    await act(async () => no(new Error('no')));
    await settle(10);
    expect(toasts.get()?.message).toBe('Couldn’t connect to Kitchen TV');
  });

  it('something waited for a TV: the player opens when it is connected; closing the sheet drops it', async () => {
    mockAir.tvs = [KITCHEN];
    const film = { key: 'v', kind: 'video' as const, source: 'library' as const, uri: 'v', name: 'v.mp4' };
    expect(cast().cast([film]).result).toBe('needsTv');
    await open();
    await press('Close');
    expect(cast().getSnapshot().waitingForTv).toBe(false);
    cast().cast([film]);
    await open();
    await settle(10_500);
    await press('Use a web browser');
    expect(cast().getSnapshot().waitingForTv).toBe(true); // S-11 connects the TV for it
    await open();
    await press('Kitchen TV');
    expect(mockPush).toHaveBeenCalledWith('/player');
  });

  it('another TV while one is casting: asks first', async () => {
    mockAir.tvs = [KITCHEN, BEDROOM];
    await open();
    await press('Kitchen TV');
    const spy = jest.spyOn(cast(), 'connect').mockResolvedValueOnce('confirmSwitch');
    await open();
    await press('Bedroom Samsung');
    expect(words()).toContain('Switch to Bedroom Samsung?');
    await press('Switch');
    expect(spy.mock.calls[1]![1]).toMatchObject({ confirmed: true });
    expect(cast().getSnapshot().tv?.name).toBe('Bedroom Samsung');
    spy.mockRestore();
  });
});

describe('iPhone', () => {
  beforeEach(() => (mockIos = true));
  afterEach(() => (mockIos = false));
  it('explains the question of the local network before iPhone asks it, once', async () => {
    setSettings(db, { localNetworkAsked: false });
    await open();
    expect(words()).toContain('Allow local network access');
    expect(tvSearch().get().searching).toBe(false); // the first look is what makes iPhone ask
    await press('Continue');
    expect(tvSearch().get().searching).toBe(true);
    await press('Close');
    await open();
    expect(words()).not.toContain('Allow local network access');
  });
  it('no "Enter IP address"; without multicast it says that DLNA is missing', async () => {
    mockAir.ssdp = false;
    await open();
    expect(button('Enter IP address')).toBeUndefined();
    expect(words()).toContain('DLNA TVs aren’t available on iPhone yet');
    expect(words()).not.toContain('Google Play services');
    mockAir.ssdp = true;
  });
});

describe('said once before the first casting', () => {
  it('public Wi-Fi, then notifications; neither comes back', async () => {
    Object.defineProperty(Platform, 'Version', { configurable: true, get: () => 34 });
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
    const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
    const request = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('denied' as never);
    setSettings(db, { notificationsAsked: false });
    mockAir.wifi = { connected: true, open: true };
    mockAir.tvs = [KITCHEN];
    await open();
    await press('Kitchen TV');
    expect(words()).toContain('You’re on public Wi-Fi');
    expect(cast().getSnapshot().phase).toBe('disconnected');
    const goOn = nodesOf(d.all().find((n) => n.props.testID === 'dialog-buttons')).filter((n) => n.props.onClick)[1];
    await tap(goOn);
    await settle(500);
    expect(words()).toContain('Continue');
    expect(request).not.toHaveBeenCalled();
    await press('Continue');
    expect(request).toHaveBeenCalledTimes(1);
    expect(cast().getSnapshot().phase).toBe('connected'); // refused, and it casts all the same
    expect([getSetting(db, 'publicWifiNoted'), getSetting(db, 'notificationsAsked')]).toEqual([true, true]);
    check.mockRestore();
    request.mockRestore();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
  });
});

describe('"⋯" of a TV', () => {
  const menu = async () => {
    rememberDevice(db, [BEDROOM, { ...BEDROOM, kind: 'dlna', id: 'uuid:b' }], 1);
    mockAir.tvs = [BEDROOM];
    await open();
    await press('More for Bedroom Samsung');
  };
  it('"Connect using DLNA" connects that way and stays chosen', async () => {
    await menu();
    await press('Connect using DLNA');
    expect(cast().getSnapshot().tv?.target.kind).toBe('dlna');
    expect(listDevices(db)[0]!.preferredKind).toBe('dlna');
  });
  it('rename', async () => {
    await menu();
    await press('Rename');
    const field = d.all().find((n) => n.props.onChangeText || n.props.onChange)!;
    await act(async () => (field.props.onChangeText ? field.props.onChangeText('Bedroom') : field.props.onChange({ nativeEvent: { text: 'Bedroom' } })));
    await press('Save');
    expect(listDevices(db)[0]!.customName).toBe('Bedroom');
  });
  it('forget asks first', async () => {
    await menu();
    await press('Forget this TV');
    expect(listDevices(db)).toHaveLength(1);
    await press('Forget');
    expect(listDevices(db)).toHaveLength(0);
  });
  it('"Test my TV" connects, then opens the test', async () => {
    await menu();
    await press('Test my TV');
    expect(mockPush).toHaveBeenCalledWith('/test-tv');
  });
});

describe('"Enter IP address"', () => {
  const type = async (text: string) => {
    const field = d.all().find((n) => n.props.onChangeText || n.props.onChange)!;
    await act(async () => (field.props.onChangeText ? field.props.onChangeText(text) : field.props.onChange({ nativeEvent: { text } })));
  };
  it('wrong, nobody there, found', async () => {
    await open();
    await press('Enter IP address');
    await press('Find TV');
    expect(words()).toContain('Enter the TV’s IP address.');
    await type('192.168.1.30');
    await press('Find TV');
    expect(words()).toContain('No TV answered at that address.');
    mockAir.probe = KITCHEN_DLNA;
    await press('Find TV');
    expect(cast().getSnapshot().tv?.name).toBe('Kitchen TV');
  });
});

describe('48 dp, names, sizes', () => {
  it.each([
    [411, 780, 1], [411, 780, 2], [320, 640, 1], [320, 640, 2], [1280, 800, 1],
  ])('%p × %p dp, text × %p', async (width, height, fontScale) => {
    mockWindow = { width, height, scale: 3, fontScale };
    rememberDevice(db, [BEDROOM], 1);
    mockAir.tvs = [KITCHEN];
    await open();
    const bs = d.all().filter((n: Node) => typeof n.props.onClick === 'function' && n.props.accessible !== false);
    expect(bs.length).toBeGreaterThan(6);
    for (const b of bs) {
      const name = b.props.accessibilityLabel as string;
      expect(name).toBeTruthy();
      expect(name).not.toMatch(/undefined|\{\{|^[a-z]+[.:][a-z]/);
      const s = flat(b.props.style);
      expect({ name, high: (s.height ?? s.minHeight) >= HIT }).toEqual({ name, high: true });
      expect({ name, inside: nodesOf(b).slice(1).filter((n) => typeof n.props.onClick === 'function' && n.props.accessible !== false).length }).toEqual({ name, inside: 0 });
    }
  });
});
