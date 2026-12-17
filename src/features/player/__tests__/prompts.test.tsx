/** S-18 and S-29 at the root of the app, with the real cast controller. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { db, getSettings, saveResume, setSettings } from '@/db';
import type { FormatCheck, MediaItem } from '@/media/types';
import { noHost, noMusic, noServer } from '@/startup/spares';
import { cast, initCast, systemClock } from '@/state';
import type { LoadRequest, TargetDevice, TargetSession, TargetState } from '@/targets/types';
import { draw, flat, tap, textOf } from '@/ui/testing';
import { HIT } from '@/ui/tokens';
import { closeTvPicker, openTvPicker } from '@/ui/tvPicker';

import { CastPrompts } from '../resume/CastPrompts';

let mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
const mockPush = jest.fn();
jest.mock('@/services/router', () => ({ router: { push: (to: string) => mockPush(to) } }));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({}) }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/db', () => {
  const { makeTestDb } = jest.requireActual('@/db/testing/testDb') as typeof import('@/db/testing/testDb');
  return { db: makeTestDb(), ...jest.requireActual('@/db/repos/devices'), ...jest.requireActual('@/db/repos/settings'), ...jest.requireActual('@/db/repos/resume') };
});

const film = (key: string, more: Partial<MediaItem> = {}): MediaItem => ({ key, kind: 'video', source: 'files', uri: `file:///${key}`, name: `${key}.mov`, durationMs: 2_885_000, sizeBytes: 412_000_000, ...more });
const HEVC: FormatCheck = { verdict: 'mayNotPlay', reasons: ['videoCodec'], formatKey: 'mp4/hevc/aac', profile: { container: 'mp4', videoCodec: 'hevc', audio: [{ codec: 'aac' }], subtitles: [] } };
const GOOD: FormatCheck = { verdict: 'good', reasons: [], formatKey: 'mp4/h264/aac', profile: null };
const TV: TargetDevice = { kind: 'cast', id: 'k', name: 'Living Room TV' };
let check: Record<string, FormatCheck>;
let loads: LoadRequest[];
function session(device: TargetDevice): TargetSession {
  const state: TargetState = { connection: 'connected', player: 'idle', positionMs: 0, at: 0 };
  const ok = async () => undefined;
  return {
    device, capabilities: { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'styled', rotateVideo: false }, getState: () => state, subscribe: () => () => undefined,
    load: async (r) => void loads.push(r), play: ok, pause: ok, seek: ok, stop: ok, setVolume: ok, setMuted: ok, end: ok,
  };
}

let d: Awaited<ReturnType<typeof draw>>;
const settle = (ms = 500) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const words = () => d.all().map(textOf).join('\n');
const button = (name: string) => d.all().find((n) => n.props.onClick && n.props.accessibilityLabel === name);
const press = async (name: string) => {
  await tap(button(name));
  await settle(1200);
};
const castIt = async (...items: MediaItem[]) => {
  await act(async () => void cast().cast(items));
  await settle();
};

beforeAll(() => {
  jest.useFakeTimers();
  initCast({
    db, clock: systemClock, random: () => 0.5, host: noHost, music: noMusic,
    providers: { cast: { kind: 'cast', availability: async () => 'ready', discover: async () => undefined, connect: async (x: TargetDevice) => session(x) } } as never,
    server: { ...noServer, start: async () => ({ ip: '1', baseUrl: 'http://1' }) as never }, network: { wifi: async () => ({ connected: true }), onWifiChange: () => () => undefined },
    media: { check: async (i: MediaItem) => check[i.key] ?? GOOD, prepare: async (r: { item: MediaItem }) => ({ url: `http://1/${r.item.key}`, mime: 'x/y', release: () => undefined }) } as never,
  });
});
beforeEach(async () => {
  mockWindow = { width: 411, height: 780, scale: 3, fontScale: 1 };
  check = {};
  loads = [];
  mockPush.mockClear();
  setSettings(db, { formatWarningsOff: [] });
  db.run('delete from resume_positions' as never);
  d = await draw(<CastPrompts />);
  await act(async () => void (await cast().connect([TV])));
});
afterEach(async () => {
  await act(async () => void cast().stopCasting());
  await settle(3000);
  await d.unmount();
});

describe('S-18', () => {
  beforeEach(() => (check = { cake: HEVC }));
  it('names the TV and the codec; nothing is sent before "Try anyway"', async () => {
    await castIt(film('cake'));
    expect(words()).toContain('This video may not play');
    expect(words()).toContain('Living Room TV might not support HEVC (H.265) video.');
    expect(words()).toContain('Video, 48:05 · 393 MB');
    expect(loads).toHaveLength(0);
    await press('Try anyway');
    expect(loads).toHaveLength(1);
    expect(words()).not.toContain('This video may not play');
    expect(getSettings(db).formatWarningsOff).toEqual([]);
  });
  it('"Don’t ask again for this TV" holds for the next film', async () => {
    await castIt(film('cake'));
    await press('Don’t ask again for this TV');
    await press('Try anyway');
    await castIt(film('cake'));
    expect(words()).not.toContain('This video may not play');
    expect(loads).toHaveLength(2);
  });
  it('"Skip" goes to the next one; alone, nothing is cast', async () => {
    await castIt(film('cake'), film('next'));
    await press('Skip');
    expect(loads.map((l) => l.item.key)).toEqual(['next']);
    await castIt(film('cake'));
    await press('Skip');
    expect(loads).toHaveLength(1);
    expect(words()).not.toContain('This video may not play');
  });
  it('"Test my TV" opens S-22, nothing is cast', async () => {
    await castIt(film('cake'));
    await press('Test my TV');
    expect(mockPush).toHaveBeenCalledWith('/test-tv');
    expect(cast().getSnapshot().prompt).toBeNull();
    expect(loads).toHaveLength(0);
  });
  it('waits until S-10 is gone', async () => {
    await act(async () => openTvPicker());
    await castIt(film('cake'));
    expect(words()).not.toContain('This video may not play');
    await act(async () => closeTvPicker());
    await settle();
    expect(words()).toContain('This video may not play');
  });
});

describe('S-29', () => {
  beforeEach(() => saveResume(db, 'film', { positionMs: 760_000, durationMs: 2_885_000 }, 1));
  it('"Resume from 12:40"', async () => {
    await castIt(film('film'));
    expect(words()).toContain('12:40 of 48:05');
    await press('Resume from 12:40');
    expect(loads[0]!.startMs).toBe(760_000);
  });
  it('a film with both questions: one after the other', async () => {
    check = { film: HEVC };
    await castIt(film('film'));
    expect(words()).not.toContain('Pick up where');
    await press('Try anyway');
    expect(words()).toContain('Pick up where you left off?');
    await press('Resume from 12:40');
    expect(loads[0]!.startMs).toBe(760_000);
  });
  it('"Start over"', async () => {
    await castIt(film('film'));
    await press('Start over');
    expect(loads[0]!.startMs).toBe(0);
  });
});

it.each([[320, 2], [411, 1], [411, 2], [1280, 1]])('%p dp, text × %p: 48 dp', async (width, fontScale) => {
  mockWindow = { width, height: 700, scale: 3, fontScale };
  check = { cake: HEVC };
  await castIt(film('cake'));
  const all = d.all().filter((n) => typeof n.props.onClick === 'function' && n.props.accessible !== false);
  expect(all.length).toBeGreaterThan(3);
  for (const b of all) {
    const s = flat(b.props.style);
    expect({ name: b.props.accessibilityLabel, high: (s.height ?? s.minHeight) >= HIT }).toMatchObject({ name: expect.any(String), high: true });
  }
});
