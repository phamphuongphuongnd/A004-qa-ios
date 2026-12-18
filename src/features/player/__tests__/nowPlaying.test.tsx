/** S-12 with the real controller put into each state of product.md §5: what is said, which buttons are there, what a tap does. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';
import { Dimensions } from 'react-native';

import { makeTestDb } from '@/db/testing/testDb';
import { quickSheets } from '@/features/library/testing/screen';
import { markTablesChanged } from '@/db/useLive';
import type { MediaItem } from '@/media/types';
import { createQueue } from '@/queue/queue';
import { setThumbBase } from '@/sources/thumbs';
import { noHost, noMedia, noMusic, noNetwork, noServer } from '@/startup/spares';
import { cast, initCast, systemClock, type CastSnapshot, type Problem } from '@/state';
import { byId, byLabel, draw, flat, nodesOf, tap, textOf, type Node } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';
import { closeTvPicker } from '@/ui/tvPicker';

import { NowPlaying, sideBySide } from '../NowPlaying';
import { fitInside, ratioOf } from '../Picture';
import { problemWords, serverOf } from '../words';

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({ useIsFocused: () => true, useFocusEffect: (fn: () => void | (() => void)) => jest.requireActual('react').useEffect(fn, [fn]) }));
jest.mock('@/services/router', () => ({ router: new Proxy({}, { get: (_t, k: string) => (mockRouter as Record<string, unknown>)[k] }) }));
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/db', () => (jest.requireActual('@/features/library/testing/db') as typeof import('@/features/library/testing/db')).testDbModule());
jest.mock('@/ui/platform', () => ({ IS_IOS: false, IS_ANDROID: true }));
jest.mock('@/sources/library', () => ({}));
jest.mock('@/sources/files', () => ({}));
jest.mock('@/media/probe', () => ({ probeMedia: async () => null }));

const FILM: MediaItem = { key: 'film', kind: 'video', source: 'smb', uri: 'smb://1/film.mkv', name: 'Family film 2025', folder: 'Home NAS › Movies › 2025', durationMs: 2_885_000 };
const SONG: MediaItem = { key: 'song', kind: 'audio', source: 'library', uri: 'content://song', name: 'Morning Light', artist: 'Ana Reyes', durationMs: 204_000 };
const PHOTO: MediaItem = { key: 'photo', kind: 'photo', source: 'library', uri: 'content://photo', name: 'Beach.jpg', folder: 'Summer trip', width: 4000, height: 3000 };
const tv = (more: Partial<NonNullable<CastSnapshot['tv']>['capabilities']> = {}, kind = 'cast') =>
  ({ deviceId: 'd1', name: 'Living Room TV', target: { kind }, capabilities: { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'styled', rotateVideo: false, ...more } }) as unknown as CastSnapshot['tv'];
type Inside = { set(p: Partial<CastSnapshot>): void; setProgress(at: number, length: number | undefined, running: boolean): void };
const set = (p: Partial<CastSnapshot>) => act(async () => (cast() as unknown as Inside).set(p));
const queueOf = (...items: MediaItem[]) => createQueue(items, {}, () => 0.5).queue;
const problem = (code: Problem['code'], more: Partial<Problem> = {}): Problem => ({ code, tvName: 'Living Room TV', item: FILM, autoSkip: false, nextAtMono: null, tooMany: false, ...more });
const CLEAN: Partial<CastSnapshot> = { phase: 'connected', connectingTo: null, status: 'playing', problem: null, sleep: null, volume: 0.6, muted: false };

beforeAll(() => {
  initCast({ db: makeTestDb(), clock: systemClock, random: () => 0.5, providers: {}, server: noServer, host: noHost, media: noMedia, music: noMusic, network: noNetwork });
});
beforeEach(async () => {
  jest.restoreAllMocks();
  Object.values(mockRouter).forEach((f) => 'mockClear' in f && f.mockClear());
  closeTvPicker();
  hideToast();
  await set({ ...CLEAN, tv: tv(), queue: queueOf(FILM, SONG) });
  await act(async () => (cast() as unknown as Inside).setProgress(760_000, 2_885_000, false));
});

const said = (all: Node[]) => all.filter((n) => n.type === 'Text' && n.props.importantForAccessibility !== 'no-hide-descendants').map(textOf);
const labels = (all: Node[]) => all.map((n) => n.props.accessibilityLabel as string | undefined).filter(Boolean);
/** Dimmed, whether it says why on a tap or not. */
const off = (all: Node[], label: string) => {
  const n = byLabel(all, label);
  return n && flat(n.props.style).opacity < 0.5;
};

it('a film that plays: everything is there, "Stop casting" last', async () => {
  const d = await draw(<NowPlaying />);
  const all = d.all();
  expect(said(all)).toEqual(expect.arrayContaining(['Casting to', 'Living Room TV', 'Family film 2025', 'Home NAS › Movies › 2025', '12:40', '48:05', '60']));
  const order = labels(all);
  const at = (l: string) => order.indexOf(l);
  for (const l of ['Close player', 'More options', 'Favorite', 'Playback position', 'Shuffle', 'Previous', 'Pause', 'Next', 'Repeat: Off', '−10 s', '+10 s', 'Mute TV', 'TV volume', 'Queue', 'Sleep timer', 'Stop casting']) expect([l, at(l) >= 0]).toEqual([l, true]);
  expect(at('Pause')).toBeLessThan(at('TV volume'));
  expect(at('Queue')).toBeLessThan(at('Stop casting'));
  expect(order.at(-1)).toBe('Stop casting');
  expect(flat(byId(all, 'play')!.props.style)).toMatchObject({ width: 76, height: 76 });
});

it('the buttons do what they say', async () => {
  const c = cast();
  const spies = (['togglePlay', 'next', 'previous', 'setShuffle', 'cycleRepeat', 'seekBy', 'setMuted'] as const).map((k) => [k, jest.spyOn(c, k).mockReturnValue(undefined as never)] as const);
  const stop = jest.spyOn(c, 'stopCasting').mockResolvedValue();
  const all = (await draw(<NowPlaying />)).all();
  for (const l of ['Pause', 'Next', 'Previous', 'Shuffle', 'Repeat: Off', '−10 s', 'Mute TV']) await tap(byLabel(all, l));
  for (const [k, s] of spies) expect([k, s.mock.calls.length]).toEqual([k, 1]);
  expect(spies[5][1]).toHaveBeenCalledWith(-10_000);
  await tap(byLabel(all, 'Queue'));
  expect(mockRouter.push).toHaveBeenCalledWith('/queue');
  await tap(byLabel(all, 'Stop casting'));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

it('♡ keeps the film in Favorites, and takes it out again', async () => {
  const d = await draw(<NowPlaying />);
  // On the phone SQLite itself says that a table changed.
  const press = async () => {
    await tap(byId(d.all(), 'favorite'));
    await act(async () => {
      markTablesChanged(['favorites']);
      await new Promise((done) => setTimeout(done, 40));
    });
  };
  await press();
  expect(byId(d.all(), 'favorite')!.props.accessibilityLabel).toBe('Remove favorite');
  await press();
  expect(byId(d.all(), 'favorite')!.props.accessibilityLabel).toBe('Favorite');
});

it('loading: says so on the picture, Play waits', async () => {
  await set({ status: 'loading' });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toContain('Loading on TV…');
  expect(off(all, 'Pause')).toBe(true);
  await tap(byLabel(all, 'Pause'));
  expect(toasts.get()?.message).toBe('Loading on TV…');
});

it('reconnecting: only "Stop casting" can be used, the others say why', async () => {
  await set({ phase: 'reconnecting', problem: problem('E-06') });
  const all = (await draw(<NowPlaying />)).all();
  expect(byId(all, 'reconnecting')).toBeTruthy();
  expect(byId(all, 'message')).toBeUndefined();
  for (const l of ['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat: Off', '−10 s', '+10 s', 'Queue', 'Sleep timer']) expect([l, off(all, l)]).toEqual([l, true]);
  expect(off(all, 'Stop casting')).toBe(false);
  await tap(byLabel(all, 'Next'));
  expect(toasts.get()?.message).toBe('Reconnecting…');
});

it('a TV that cannot seek, and one that keeps its volume', async () => {
  await set({ tv: tv({ seek: false, volume: false }) });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toEqual(expect.arrayContaining(['This TV doesn’t support seeking for this file.', 'This TV controls its own volume.']));
  expect(off(all, '+10 s')).toBe(true);
  expect(byLabel(all, 'TV volume')).toBeUndefined();
});

it('connected, the old queue waits: "Ready on …", and Play can be used', async () => {
  await set({ status: 'idle' });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toContain('Ready on Living Room TV');
  expect(off(all, 'Play')).toBe(false);
  expect(off(all, '−10 s')).toBe(true);
});

it('no TV: the header says so, no volume, no "Stop casting"', async () => {
  await set({ phase: 'disconnected', tv: null, status: 'idle', volume: undefined });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toContain('Not connected');
  expect(said(all)).not.toContain('Casting to');
  // The places stay (nothing moves when the TV goes and comes back), empty and out of reach of fingers and screen readers.
  const hiddenWith = (label: string) => all.some((n) => n.props.importantForAccessibility === 'no-hide-descendants' && nodesOf(n).some((m) => m.props.accessibilityLabel === label));
  expect([hiddenWith('Stop casting'), hiddenWith('TV volume')]).toEqual([true, true]);
  expect(off(all, 'Queue')).toBe(false);
  await tap(byLabel(all, 'Sleep timer'));
  expect(toasts.get()?.message).toBe('Not connected');
});

it('queue finished, and stopped on the TV', async () => {
  await set({ status: 'finished' });
  const d = await draw(<NowPlaying />);
  expect(said(d.all())).toEqual(expect.arrayContaining(['Queue finished', 'Living Room TV is still connected.']));
  expect(byLabel(d.all(), 'Play again')).toBeTruthy();
  await tap(byLabel(d.all(), 'Browse library'));
  expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');

  await set({ phase: 'disconnected', tv: null, status: 'idle', problem: problem('takenOver') });
  expect(said(d.all())).toContain('Casting was stopped on the TV.');
  expect(byLabel(d.all(), 'Choose another TV')).toBeTruthy();
  const play = jest.spyOn(cast(), 'play').mockReturnValue('needsTv');
  const again = jest.spyOn(cast(), 'reconnect').mockResolvedValue('connected');
  await tap(byLabel(d.all(), 'Play again'));
  expect([play.mock.calls.length, again.mock.calls.length]).toEqual([1, 1]);
});

const HEVC = { verdict: 'mayNotPlay' as const, reasons: ['videoCodec' as const], formatKey: 'mp4/hevc/aac', profile: { container: 'mp4', videoCodec: 'hevc', audio: [{ codec: 'aac' }], subtitles: [] } };
it.each<[string, Problem, boolean, string, string, string[]]>([
  ['E-03', problem('E-03'), true, 'Wi-Fi changed', 'Casting stopped because your phone joined a different network.', ['Choose a TV']],
  ['E-04', problem('E-04'), true, 'Lost connection to Living Room TV', 'Your queue is saved.', ['Reconnect', 'Choose another TV']],
  ['E-06 codec', problem('E-06', { reason: 'unsupported', check: HEVC }), true, 'Living Room TV couldn’t play this file', 'It may not support HEVC (H.265) video.', ['Skip', 'Try again', 'Test my TV']],
  ['E-06 last item', problem('E-06', { reason: 'unknown' }), false, 'Living Room TV couldn’t play this file', 'It may not support this format.', ['Try again', 'Test my TV']],
  ['E-06 not fetched', problem('E-06', { reason: 'fetchFailed' }), false, 'Living Room TV couldn’t play this file', 'The TV couldn’t get the file from this phone. Check that both are on the same Wi-Fi.', ['Try again', 'Test my TV']],
  ['E-07', problem('E-07'), true, 'Can’t reach Home NAS', 'Check that it’s on and connected.', ['Try again', 'Skip']],
  ['E-08', problem('E-08'), true, 'File not found', 'It may have been moved or deleted.', ['Skip', 'Remove']],
  ['E-09', problem('E-09'), true, 'Nothing on the TV?', 'Living Room TV says it’s playing, but it hasn’t moved. The format may not be supported.', ['Try again', 'Skip', 'Test my TV']],
  ['three in a row', problem('E-06', { tooMany: true }), true, 'Living Room TV couldn’t play this file', 'Three files in a row didn’t play. Check what the TV can play.', ['Test my TV', 'Try again']],
])('%s: the message takes the place of the picture, the buttons stay', async (_name, p, next, title, body, buttons) => {
  const gone = p.code === 'E-03' || p.code === 'E-04';
  await set({ queue: next ? queueOf(FILM, SONG) : queueOf(FILM), problem: p, status: gone ? 'idle' : p.tooMany ? 'stopped' : 'failed', ...(gone ? { phase: 'disconnected' as const, tv: null } : {}) });
  const all = (await draw(<NowPlaying />)).all();
  expect(byId(all, 'art')).toBeUndefined();
  expect(said(all)).toEqual(expect.arrayContaining([title, body]));
  const order = labels(all);
  expect(order.filter((l) => buttons.includes(l!))).toEqual(buttons);
  expect(byId(all, 'play')).toBeTruthy();
});

it('a failed item counts down to the next one', async () => {
  await set({ status: 'failed', problem: problem('E-06', { autoSkip: true, nextAtMono: systemClock.mono() + 60_000 }) });
  const d = await draw(<NowPlaying />);
  expect(said(d.all())).toEqual(expect.arrayContaining([expect.stringMatching(/^Next item in (60|5\d) s$/)]));
  await d.unmount();
});

it('one minute before the sleep timer: "Add 15 min" stands above the controls', async () => {
  await set({ sleep: { mode: 'minutes', minutesLeft: 1, warning: true } });
  const add = jest.spyOn(cast(), 'addSleep').mockReturnValue();
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toContain('Stopping in 1 minute');
  expect(labels(all).indexOf('Add 15 min')).toBeLessThan(labels(all).indexOf('Pause'));
  await tap(byLabel(all, 'Add 15 min'));
  expect(add).toHaveBeenCalled();
  expect(byId(all, 'sleep')!.props.accessibilityLabel).toBe('1 min left');
});

it('photos: their place in the row, no seek bar, no volume', async () => {
  await set({ queue: queueOf(PHOTO, { ...PHOTO, key: 'p2' }) });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toContain('1 of 2');
  for (const l of ['Playback position', 'TV volume', '−10 s', 'Shuffle']) expect(byLabel(all, l)).toBeUndefined();
  for (const l of ['Previous', 'Pause', 'Next', 'Rotate', '5 s each', 'Queue', 'Favorite', 'Stop casting']) expect([l, !!byLabel(all, l)]).toEqual([l, true]);
  expect(byId(all, 'photo-line')!.children).toHaveLength(2);
});

it('photos: loading the next one does not blink, Pause can be used', async () => {
  await set({ queue: queueOf(PHOTO, { ...PHOTO, key: 'p2' }), status: 'loading' });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).not.toContain('Loading on TV…');
  expect(off(all, 'Pause')).toBe(false);
});

it('one photo: its name, no speed', async () => {
  await set({ queue: queueOf(PHOTO), status: 'playing' });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toEqual(expect.arrayContaining(['Beach.jpg', 'Summer trip']));
  expect(byId(all, 'speed')).toBeUndefined();
});

it('Rotate and Speed of a slideshow', async () => {
  await set({ queue: queueOf(PHOTO, { ...PHOTO, key: 'p2' }) });
  const turn = jest.spyOn(cast(), 'rotate').mockReturnValue('ok');
  const speed = jest.spyOn(cast(), 'setPhotoSeconds').mockReturnValue();
  quickSheets();
  const d = await draw(<NowPlaying />);
  await tap(byLabel(d.all(), 'Rotate'));
  expect(turn).toHaveBeenCalledTimes(1);
  await tap(byId(d.all(), 'speed'));
  await tap(byLabel(d.all(), '15 s'));
  expect(speed).toHaveBeenCalledWith(15);
});

it('Manual: the button says so, Next stays on at the last photo, and Speed offers it', async () => {
  await set({ queue: { ...queueOf(PHOTO, { ...PHOTO, key: 'p2' }), index: 1 }, photoSeconds: 0, status: 'playing' });
  const speed = jest.spyOn(cast(), 'setPhotoSeconds').mockReturnValue();
  quickSheets();
  const d = await draw(<NowPlaying />);
  expect([!!byLabel(d.all(), 'Manual'), !!byLabel(d.all(), '5 s each'), off(d.all(), 'Next')]).toEqual([true, false, false]);
  await set({ photoSeconds: 5 });
  expect(off(d.all(), 'Next')).toBe(true);
  await tap(byId(d.all(), 'speed'));
  await tap(byLabel(d.all(), 'Manual'));
  expect(speed).toHaveBeenCalledWith(0);
});

it('the menu: Details, Add to playlist, Rotate video with its reason, Test my TV', async () => {
  quickSheets();
  const d = await draw(<NowPlaying />);
  await tap(byId(d.all(), 'more'));
  for (const l of ['Details', 'Add to playlist', 'Rotate video', 'Test my TV']) expect([l, !!byLabel(d.all(), l)]).toEqual([l, true]);
  await tap(byLabel(d.all(), 'Rotate video'));
  expect(toasts.get()?.message).toBe('Only a web browser can rotate video. This TV shows it as recorded.');
  await tap(byId(d.all(), 'more'));
  await tap(byLabel(d.all(), 'Details'));
  expect(said(d.all())).toEqual(expect.arrayContaining(['Details', 'Video, 48:05']));
});

it('AirPlay: its own words, and no volume bar', async () => {
  await set({ tv: tv({ volume: false }, 'airplay') });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toEqual(expect.arrayContaining(['AirPlay to', 'Change the volume with your phone’s buttons or the TV remote.']));
});

it('the queue was cleared meanwhile', async () => {
  await set({ queue: queueOf(), status: 'idle' });
  const all = (await draw(<NowPlaying />)).all();
  expect(said(all)).toContain('Nothing in the queue');
  expect(byLabel(all, 'Close player')).toBeTruthy();
});

it('every button is 48 dp at least', async () => {
  const all = (await draw(<NowPlaying />)).all();
  for (const n of all.filter((x) => x.props.accessibilityRole === 'button')) {
    const s = flat(typeof n.props.style === 'function' ? n.props.style({ pressed: false }) : n.props.style);
    expect([n.props.accessibilityLabel, (s.minHeight ?? s.height) >= 48]).toEqual([n.props.accessibilityLabel, true]);
  }
});

describe('sizes', () => {
  it('two columns on a tablet on its side only', () => {
    expect([sideBySide(1280, 800), sideBySide(800, 1280), sideBySide(360, 800), sideBySide(411, 320)]).toEqual([true, false, false, false]);
  });
  it('the picture fits its place', () => {
    expect(fitInside(16 / 9, 336, 290)).toEqual({ width: 336, height: 189 });
    expect(fitInside(16 / 9, 336, 104)).toEqual({ width: 185, height: 104 });
    expect(ratioOf(SONG)).toBe(1);
    expect(ratioOf({ kind: 'video', width: 1080, height: 2400 })).toBeCloseTo(9 / 16);
  });
  it('on a tablet on its side the controls scroll by themselves', async () => {
    const old = Dimensions.get('window');
    Dimensions.set({ window: { width: 1280, height: 800, scale: 1, fontScale: 1 } });
    const all = (await draw(<NowPlaying />, { width: 1280, height: 800 })).all();
    expect(byId(all, 'controls')).toBeTruthy();
    Dimensions.set({ window: old });
  });
});

it('words: the server is the first part of the folder', () => {
  expect(serverOf(FILM)).toBe('Home NAS');
  expect(problemWords(problem('E-07', { item: { ...FILM, folder: undefined } }), true)?.title).toBe('Server offline');
  expect(problemWords(problem('takenOver'), true)).toBeNull();
});

it('a song whose cover cannot be loaded: the note stands in the frame, not an empty box', async () => {
  const song = { ...SONG, thumbUri: 'content://media/external/audio/albumart/7' };
  await set({ queue: queueOf(song) });
  const d = await draw(<NowPlaying />);
  const pictures = () => d.all().filter((n) => n.type === 'ViewManagerAdapter_ExpoImage' && n.props.recyclingKey === 'song');
  expect(pictures()).toHaveLength(1);
  await act(async () => pictures()[0]!.props.onError({ nativeEvent: { error: 'gone' } }));
  expect(pictures()).toHaveLength(0);
  expect(byId(d.all(), 'art')).toBeDefined();
});

it('Q1-03: a big photo of the phone is never its own placeholder (decoded at full size: 192 MB for 8000 × 6000)', async () => {
  const big = { ...PHOTO, uri: 'content://media/external/images/media/5', thumbUri: 'content://media/external/images/media/5', width: 8000, height: 6000 };
  const placeholders = async () => {
    await set({ queue: queueOf(big) });
    const d = await draw(<NowPlaying />);
    const found = d.all().filter((n) => n.type === 'ViewManagerAdapter_ExpoImage' && n.props.recyclingKey === 'photo').map((n) => n.props.placeholder);
    await d.unmount();
    return found;
  };
  setThumbBase(null); // no small pictures (Android 7–9, a file from Files): none at all
  expect(await placeholders()).toEqual([[]]);
  setThumbBase('content://app.thumbs/');
  expect(await placeholders()).toEqual([[{ uri: 'content://app.thumbs/photo/5' }]]);
  setThumbBase(undefined);
});
