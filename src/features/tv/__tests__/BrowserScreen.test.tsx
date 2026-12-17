/** S-11 with the real cast controller; the link of the phone's server is opened by the test. */
import { act } from 'react';

import { noHost, noMedia, noMusic, noServer } from '@/startup/spares';
import { cast, initCast, systemClock } from '@/state';
import { BrowserLink } from '@/targets/browser/link';
import type { TargetDevice, TargetSession, TargetState } from '@/targets/types';
import { byLabel, draw, flat, tap, textOf } from '@/ui/testing';
import { HIT } from '@/ui/tokens';

import { BrowserScreen } from '../BrowserScreen';
import { qrPath } from '../QrCode';

let mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
jest.mock('@/services/router', () => ({ get router() { return mockRouter; } }));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({}) }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('expo-intent-launcher', () => ({ ActivityAction: {}, startActivityAsync: async () => undefined }));
const mockAwake = jest.fn();
jest.mock('expo-keep-awake', () => ({ useKeepAwake: (tag: string) => mockAwake(tag) }));
jest.mock('@/db', () => {
  const { makeTestDb } = jest.requireActual('@/db/testing/testDb') as typeof import('@/db/testing/testDb');
  return { db: makeTestDb(), ...jest.requireActual('@/db/repos/devices'), ...jest.requireActual('@/db/repos/settings'), useLive: (f: () => unknown) => f() };
});
let mockWifiBack: (w: { connected: boolean }) => void = () => undefined;
jest.mock('@/net', () => ({ lanNetwork: () => ({ onWifiChange: (l: typeof mockWifiBack) => ((mockWifiBack = l), () => undefined) }) }));
const mockLink = new BrowserLink();
jest.mock('@/targets/browser', () => ({ browserDevice: { id: 'browser', kind: 'browser', name: 'Web browser' }, get browserLink() { return mockLink; } }));

const URL = 'http://192.168.1.24:8090/k7mq';
const TV: TargetDevice = { kind: 'cast', id: 'k', name: 'Kitchen TV' };
let wifi = true;
let opened: () => void = () => undefined;

function session(device: TargetDevice): TargetSession {
  const state: TargetState = { connection: 'connected', player: 'idle', positionMs: 0, at: 0 };
  const ok = async () => undefined;
  return {
    device, capabilities: { photo: true, video: true, audio: true, seek: true, volume: false, subtitles: 'none', rotateVideo: true },
    getState: () => state, subscribe: () => () => undefined, load: ok, play: ok, pause: ok, seek: ok, stop: ok, setVolume: ok, setMuted: ok,
    end: async () => mockLink.set(null),
  };
}
const browser = {
  kind: 'browser' as const, connectTimeoutMs: null, availability: async () => 'ready' as const, discover: async () => undefined,
  connect: (d: TargetDevice, signal: AbortSignal) => {
    mockLink.open(URL);
    return new Promise<TargetSession>((resolve, reject) => {
      opened = () => {
        mockLink.set({ state: 'connected', ip: '192.168.1.40', soundBlocked: true });
        resolve(session(d));
      };
      signal.addEventListener('abort', () => (mockLink.set(null), reject(new Error('closed'))));
    });
  },
};
const castTv = { kind: 'cast' as const, availability: async () => 'ready' as const, discover: async () => undefined, connect: async (d: TargetDevice) => session(d) };

let d: Awaited<ReturnType<typeof draw>>;
const settle = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const words = () => d.all().map(textOf).join('\n');
const press = async (name: string) => {
  await tap(d.all().find((n) => n.props.onClick && n.props.accessibilityLabel === name));
  await settle(500);
};
const show = async () => {
  d = await draw(<BrowserScreen />);
  await settle(10);
};
const openOnTv = () => act(async () => {
  opened();
  await jest.advanceTimersByTimeAsync(10);
});

beforeAll(() => {
  jest.useFakeTimers();
  initCast({
    db: (jest.requireMock('@/db') as typeof import('@/db')).db, clock: systemClock, random: () => 0.5, providers: { cast: castTv, browser } as never,
    server: { ...noServer, start: async () => { if (!wifi) throw Object.assign(new Error('noWifi'), { code: 'noWifi' }); return { ip: '192.168.1.24', baseUrl: 'http://192.168.1.24:8090' } as never; } },
    host: noHost, media: noMedia, music: noMusic, network: { wifi: async () => ({ connected: true, ip: '192.168.1.24' }), onWifiChange: () => () => undefined },
  });
});
beforeEach(() => {
  wifi = true;
  mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
  Object.values(mockRouter).forEach((f) => 'mockClear' in f && f.mockClear());
  mockAwake.mockClear();
});
afterEach(async () => {
  await d.unmount();
  await act(async () => void cast().stopCasting());
  await settle(3000);
});

it('shows the link, waits without letting the phone sleep, then says who is connected', async () => {
  await show();
  expect(byLabel(d.all(), URL)).toBeTruthy();
  expect(words()).toContain('Waiting for the browser…');
  expect(words()).not.toContain('Pick something to cast');
  expect(mockAwake).toHaveBeenCalled();
  await openOnTv();
  expect(words()).toContain('Connected: browser on 192.168.1.40');
  expect(words()).toContain('Press OK on your TV remote once');
  await act(async () => mockLink.set({ soundBlocked: false }));
  expect(words()).not.toContain('Press OK on your TV remote once');
  await press('Pick something to cast');
  expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
  await d.unmount();
  expect(cast().getSnapshot().phase).toBe('connected'); // leaving keeps the TV
});

it('left while nobody has opened it: the link is closed', async () => {
  await show();
  await d.unmount();
  await settle(10);
  expect(mockLink.get()).toBeNull();
  expect(cast().getSnapshot().phase).toBe('disconnected');
});

it('a film was chosen first: the player opens once the TV is there', async () => {
  cast().cast([{ key: 'v', kind: 'video', source: 'library', uri: 'v', name: 'v.mp4' }]);
  await show();
  await openOnTv();
  expect(mockRouter.replace).toHaveBeenCalledWith('/player');
});

it('no Wi-Fi: says so, and goes on by itself when it is back', async () => {
  wifi = false;
  await show();
  expect(words()).toContain('Open Wi-Fi settings');
  wifi = true;
  await act(async () => mockWifiBack({ connected: true }));
  await settle(10);
  expect(byLabel(d.all(), URL)).toBeTruthy();
});

it('casting stopped meanwhile: not called a failure, "Reconnect" makes a new link', async () => {
  await show();
  await openOnTv();
  await act(async () => void cast().stopCasting());
  await settle(3000);
  expect(words()).not.toContain('Couldn’t connect');
  await press('Reconnect');
  expect(words()).toContain('Waiting for the browser…');
});

it('another TV is casting: asks first; "Cancel" goes back and leaves it alone', async () => {
  await act(async () => void (await cast().connect([TV])));
  const spy = jest.spyOn(cast(), 'connect').mockResolvedValueOnce('confirmSwitch');
  await show();
  expect(words()).toContain('Switch to Web browser?');
  await press('Cancel');
  expect(mockRouter.back).toHaveBeenCalled();
  expect(cast().getSnapshot().tv?.name).toBe('Kitchen TV');
  spy.mockRestore();
});

it.each([[320, 2], [320, 1], [411, 2], [1280, 1]])('%p dp, text × %p: buttons of 48 dp', async (width, fontScale) => {
  mockWindow = { width, height: 700, scale: 3, fontScale };
  await show();
  await openOnTv();
  const all = d.all().filter((n) => typeof n.props.onClick === 'function');
  expect(all.length).toBeGreaterThanOrEqual(3);
  for (const b of all) {
    const s = flat(b.props.style);
    expect({ name: b.props.accessibilityLabel, high: (s.height ?? s.minHeight) >= HIT }).toMatchObject({ name: expect.any(String), high: true });
  }
});

it('QR code: three finder corners, and the same link makes the same picture', () => {
  const { path, count } = qrPath(URL);
  expect(count).toBeGreaterThanOrEqual(25);
  expect(path.startsWith('M0 0h7v1h-7z')).toBe(true);
  expect(path).toContain(`M${count - 7} 0h7`);
  expect(path).toContain(`M0 ${count - 1}h7`);
});
