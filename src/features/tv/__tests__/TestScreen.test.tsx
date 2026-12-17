/** S-22 with the real cast controller and database; the TV and the three files are played by the test. */
import { act } from 'react';
import { BackHandler } from 'react-native';

import { db, getDevice, listDevices, listRecents, rememberDevice } from '@/db';
import type { MediaItem } from '@/media/types';
import { noHost, noMusic, noServer } from '@/startup/spares';
import { cast, initCast, systemClock } from '@/state';
import type { LoadRequest, TargetDevice, TargetKind, TargetSession, TargetState } from '@/targets/types';
import { draw, flat, nodesOf, tap, textOf } from '@/ui/testing';
import { HIT } from '@/ui/tokens';
import { closeTvPicker } from '@/ui/tvPicker';

import { SEND_MS } from '../testRun';
import { TestScreen } from '../TestScreen';

let mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
jest.mock('@/services/router', () => ({ get router() { return mockRouter; } }));
let mockParams: { tv?: string } = {};
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({}) }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('expo-intent-launcher', () => ({ ActivityAction: {}, startActivityAsync: async () => undefined }));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
jest.mock('@/db', () => {
  const { makeTestDb } = jest.requireActual('@/db/testing/testDb') as typeof import('@/db/testing/testDb');
  return {
    db: makeTestDb(), ...jest.requireActual('@/db/repos/devices'), ...jest.requireActual('@/db/repos/settings'), ...jest.requireActual('@/db/repos/recents'), useLive: (f: () => unknown) => f(),
  };
});
const mockMedia = jest.fn();
jest.mock('../testMedia', () => ({ loadTestMedia: () => mockMedia() }));
const mockCopied = jest.fn();
jest.mock('../clipboard', () => ({ copy: (s: string) => mockCopied(s) }));

const item = (kind: MediaItem['kind'], key = `test:${kind}`): MediaItem => ({ key, kind, source: 'files', uri: `file:///${key}`, name: key, durationMs: kind === 'photo' ? undefined : 3000 });
const KITCHEN: TargetDevice = { kind: 'cast', id: 'k', name: 'Kitchen TV', ip: '192.168.1.30' };
const BEDROOM: TargetDevice = { kind: 'cast', id: 'b', name: 'Bedroom TV', ip: '192.168.1.31' };

/** What the TV does with each kind. */
let does: Record<string, 'plays' | 'fails' | 'silent'>;
let loads: LoadRequest[];
let answers: boolean;
let tell: (patch: Partial<TargetState>) => void;
let ended: jest.Mock;
let fetched: (e: { url: string; bytesSent: number; at: number; done: boolean }) => void = () => undefined;
function session(device: TargetDevice): TargetSession {
  let state: TargetState = { connection: 'connected', player: 'idle', positionMs: 0, at: 0 };
  const ls = new Set<(s: TargetState) => void>();
  const say = (patch: Partial<TargetState>) => {
    state = { ...state, ...patch, at: Date.now() };
    ls.forEach((l) => l(state));
  };
  tell = say;
  const ok = async () => undefined;
  return {
    device, capabilities: { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'none', rotateVideo: false },
    getState: () => state, subscribe: (l) => (ls.add(l), () => void ls.delete(l)),
    load: async (r) => {
      loads.push(r);
      const how = does[r.item.kind];
      say({ player: 'loading', error: undefined }); // after load the state is about the new item (docs/lanes/L3.md)
      setTimeout(() => {
        // A photo counts once the TV has read all of it.
        if (how === 'plays') fetched({ url: r.url, bytesSent: 9, at: Date.now(), done: true });
        if (how !== 'silent') say({ player: how === 'plays' ? 'playing' : 'failed', error: how === 'fails' ? 'unsupported' : undefined, positionMs: 0 });
      }, 100);
    },
    play: ok, pause: ok, seek: ok, stop: async () => say({ player: 'idle' }), setVolume: ok, setMuted: ok, end: ended,
  };
}
const provider = (kind: TargetKind) => ({
  kind, availability: async () => 'ready' as const, discover: async () => undefined,
  connect: async (d: TargetDevice) => (answers ? session(d) : Promise.reject(new Error('no'))),
});

let d: Awaited<ReturnType<typeof draw>>;
const settle = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const words = () => d.all().map(textOf).join('\n');
const button = (name: string) => d.all().find((n) => n.props.onClick && n.props.accessibilityLabel === name);
const press = async (name: string) => {
  await tap(button(name));
  await settle(500);
};
const connect = (tv = KITCHEN) => act(async () => void (await cast().connect([tv])));
const show = async () => {
  d = await draw(<TestScreen />);
  await settle(50);
};

beforeAll(() => {
  jest.useFakeTimers();
  initCast({
    db, clock: systemClock, random: () => 0.5, providers: { cast: provider('cast'), airplay: provider('airplay') } as never,
    server: { ...noServer, start: async () => ({ ip: '1', baseUrl: 'http://1' }) as never, onFetch: (l) => ((fetched = l), () => undefined) },
    host: noHost, music: noMusic, network: { wifi: async () => ({ connected: true }), onWifiChange: () => () => undefined },
    media: {
      check: async () => ({ verdict: 'good' }) as never,
      prepare: async (r: { item: MediaItem }) => ({ url: `http://1/${r.item.key}`, mime: 'x/y', release: () => undefined }) as never,
    } as never,
  });
});
beforeEach(() => {
  mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
  mockParams = {};
  does = { photo: 'plays', video: 'plays', audio: 'plays' };
  loads = [];
  answers = true;
  ended = jest.fn(async () => undefined);
  Object.values(mockRouter).forEach((f) => 'mockClear' in f && f.mockClear());
  mockCopied.mockClear();
  db.run('delete from devices' as never);
  db.run('delete from recents' as never);
  closeTvPicker();
  mockMedia.mockResolvedValue({ photo: item('photo'), video: item('video'), audio: item('audio') });
});
afterEach(async () => {
  await d.unmount();
  await act(async () => void cast().stopCasting());
  await settle(3000);
});

it('three steps: nothing to answer before the TV has it; the answers are kept for this TV', async () => {
  await connect();
  await show();
  expect(words()).toContain('See what Kitchen TV can play');
  await tap(button('Start test'));
  expect(words()).toContain('Step 1 of 3');
  expect(words()).toContain('Sending to the TV…');
  expect(button('Yes')).toBeUndefined();
  await settle(500);
  expect(words()).toContain('Can you see the photo on the TV?');
  await tap(button('Yes'));
  // The photo is still on the TV: that must not count for the video.
  expect(words()).toContain('Sending to the TV…');
  await settle(500);
  expect(words()).toContain('Is the video playing?');
  await press('Yes');
  expect(words()).toContain('Can you hear the sound on the TV?');
  await press('No');
  expect(loads.map((l) => l.item.kind)).toEqual(['photo', 'video', 'audio']);
  expect(words()).toContain('Sound doesn’t work.');
  expect(words()).not.toContain('Photos, video and sound all work.');
  expect(listDevices(db)[0]!.testResult).toMatchObject({ photo: true, video: true, audio: false });
  // Nothing of the test stays behind, and the TV stays connected.
  expect(listRecents(db)).toEqual([]);
  expect(cast().getSnapshot()).toMatchObject({ phase: 'connected', status: 'idle', queue: { entries: [] } });
  await press('Copy result');
  expect(mockCopied.mock.calls[0][0]).toMatch(/^Kitchen TV\nTested .+\nPhoto: Works\nShort video: Works\nSound: Doesn’t work$/);
  await press('Done');
  expect(mockRouter.back).toHaveBeenCalled();
});

it('a file the TV refuses, and one it never answers for: both "doesn’t work", and the test goes on', async () => {
  does = { photo: 'fails', video: 'silent', audio: 'plays' };
  await connect();
  await show();
  await press('Start test');
  expect(words()).toContain('Step 2 of 3');
  await settle(SEND_MS);
  expect(words()).toContain('Step 3 of 3');
  await press('Yes');
  expect(listDevices(db)[0]!.testResult).toMatchObject({ photo: false, video: false, audio: true });
  does = { photo: 'plays', video: 'plays', audio: 'plays' };
  await press('Run again');
  for (let i = 0; i < 3; i++) await press('Yes');
  expect(words()).toContain('Photos, video and sound all work.');
});

it.each(['Cancel', 'Back'])('%s: "The test stopped.", the old result and the TV stay', async (how) => {
  let back: () => unknown = () => false;
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, l: () => unknown) => ((back = l), { remove: () => undefined })) as never);
  await connect();
  await show();
  await press('Start test');
  if (how === 'Cancel') await press('Cancel');
  else await act(async () => expect(back()).toBe(true));
  await settle(500);
  expect(words()).toContain('The test stopped.');
  expect(listDevices(db)[0]!.testResult).toBeNull();
  expect(ended).not.toHaveBeenCalled();
  expect(cast().getSnapshot().phase).toBe('connected');
  spy.mockRestore();
});

it('the TV is gone in the middle: stopped; "Run again" connects it again', async () => {
  await connect();
  await show();
  await press('Start test');
  await act(async () => tell({ connection: 'ended', endReason: 'lost' }));
  await settle(3000);
  expect(words()).toContain('The test stopped.');
  await press('Run again');
  expect(cast().getSnapshot().phase).toBe('connected');
  expect(button('Start test')).toBeTruthy();
});

it('something is playing: asks before it stops', async () => {
  await connect();
  cast().cast([item('video', 'film')]);
  await settle(500);
  await show();
  await press('Start test');
  expect(words()).toContain('What’s playing now will stop.');
  expect(loads).toHaveLength(1);
  await press('Cancel');
  expect(loads).toHaveLength(1);
  await press('Start test');
  const yes = nodesOf(d.all().find((n) => n.props.testID === 'dialog-buttons')).filter((n) => n.props.onClick)[1];
  await tap(yes);
  await settle(500);
  expect(loads[1]!.item.kind).toBe('photo');
});

describe('?tv=<id> (Saved TVs)', () => {
  it('connects that TV first', async () => {
    mockParams = { tv: rememberDevice(db, [BEDROOM], 1).id };
    await show();
    expect(words()).toContain('See what Bedroom TV can play');
    expect(getDevice(db, mockParams.tv!)).toBeTruthy();
  });
  it('it does not answer: says so, "Try again"', async () => {
    mockParams = { tv: rememberDevice(db, [BEDROOM], 1).id };
    answers = false;
    await show();
    expect(words()).toContain('Couldn’t connect to Bedroom TV');
    answers = true;
    await press('Try again');
    expect(words()).toContain('See what Bedroom TV can play');
  });
  it('another TV is casting: asks; "Cancel" leaves it alone', async () => {
    const { id } = rememberDevice(db, [BEDROOM], 1);
    await connect();
    cast().cast([item('video', 'film')]);
    await settle(500);
    mockParams = { tv: id };
    await show();
    expect(words()).toContain('Switch to Bedroom TV?');
    await press('Cancel');
    expect(mockRouter.back).toHaveBeenCalled();
    expect(cast().getSnapshot().tv?.name).toBe('Kitchen TV');
  });
});

it('no TV: S-10 is asked for; a TV chosen there → on with the test; closed → back', async () => {
  await show();
  await connect();
  await act(async () => closeTvPicker());
  await settle(50);
  expect(words()).toContain('See what Kitchen TV can play');
  await d.unmount();
  await act(async () => void cast().stopCasting());
  await settle(3000);
  await show();
  expect(mockRouter.back).not.toHaveBeenCalled();
  await act(async () => closeTvPicker());
  expect(mockRouter.back).toHaveBeenCalled();
});

it('the files cannot be written (disk full): says so, "Try again" works', async () => {
  mockMedia.mockRejectedValueOnce(new Error('ENOSPC'));
  await connect();
  await show();
  expect(words()).toContain('The test stopped.');
  await press('Try again');
  expect(button('Start test')).toBeTruthy();
});

it('AirPlay takes no photos: two steps', async () => {
  await connect({ kind: 'airplay', id: 'airplay', name: 'Apple TV' });
  await show();
  await press('Start test');
  expect(words()).toContain('Step 1 of 2');
  await press('Yes');
  await press('Yes');
  expect(loads.map((l) => l.item.kind)).toEqual(['video', 'audio']);
  expect(listDevices(db)[0]!.testResult).toMatchObject({ photo: null, video: true, audio: true });
  expect(words()).not.toContain('Photos, video and sound all work.');
});

it.each([[320, 2], [411, 1], [411, 2], [1280, 1]])('%p dp, text × %p: buttons of 48 dp on every page', async (width, fontScale) => {
  mockWindow = { width, height: 700, scale: 3, fontScale };
  await connect();
  await show();
  const check = () => {
    const all = d.all().filter((n) => typeof n.props.onClick === 'function');
    expect(all.length).toBeGreaterThan(0);
    for (const b of all) {
      const s = flat(b.props.style);
      expect({ name: b.props.accessibilityLabel, high: (s.height ?? s.minHeight) >= HIT }).toMatchObject({ name: expect.any(String), high: true });
    }
  };
  check();
  await press('Start test');
  check();
  for (let i = 0; i < 3; i++) await press('Yes');
  check();
});
