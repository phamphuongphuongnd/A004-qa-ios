/** S-17: names, which one is on, files, timing. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import type { MediaItem, MediaProfile, SubtitleTrackInfo } from '@/media/types';
import { draw, flat, tap, textOf } from '@/ui/testing';
import { HIT } from '@/ui/tokens';

import { SubtitlesSheet } from '../subtitles/SubtitlesSheet';
import { activeCaption, offsetText, trackName, type SubtitleFile } from '../subtitles/tracks';

let mockWindow = { width: 411, height: 900, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/' }));
jest.mock('@/db', () => ({ db: {}, getSettings: () => ({ subtitleSize: 'medium', subtitleBackground: 'dim' }), getNetworkFolder: (_: unknown, id: string) => (id === 'nas' ? { id } : null), useLive: (f: () => unknown) => f() }));
const mockSmb = jest.fn();
jest.mock('@/sources/smb', () => ({ smb: { subtitles: () => mockSmb() } }));
jest.mock('@/sources/mediaServer', () => ({ mediaServers: { open: async () => Promise.reject(new Error('off')) } }));
const mockPick = jest.fn();
jest.mock('expo-document-picker', () => ({ getDocumentAsync: () => mockPick() }));
const mockCues = jest.fn();
jest.mock('@/media/subtitles', () => ({ loadSubtitleFile: () => mockCues() }));

const mockSnap = {
  phase: 'connected', tv: { name: 'TV', target: { kind: 'cast' }, capabilities: { subtitles: 'styled' } }, profile: null as MediaProfile | null, caption: 'auto' as unknown, captionOffsetMs: 0,
  queue: { entries: [] as { item: MediaItem }[], index: 0 },
};
const mockCast = { setCaption: jest.fn(), setCaptionOffset: jest.fn(), setSubtitleStyle: jest.fn(), getSnapshot: () => mockSnap };
jest.mock('@/state', () => ({ useCast: (f: (s: typeof mockSnap) => unknown) => f(mockSnap), cast: () => mockCast }));

const track = (index: number, more: Partial<SubtitleTrackInfo> = {}): SubtitleTrackInfo => ({ index, codec: 'srt', text: true, ...more });
const profile = (...subtitles: SubtitleTrackInfo[]): MediaProfile => ({ container: 'mkv', audio: [], subtitles });
const FILM: MediaItem = { key: 'f', kind: 'video', source: 'library', uri: 'f', name: 'Family film 2025.mkv' };
const NAS: MediaItem = { ...FILM, key: 'smb:nas/f', source: 'smb', sourceId: 'nas' };

let d: Awaited<ReturnType<typeof draw>>;
const settle = (ms = 300) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const words = () => d.all().map(textOf).join('\n');
const button = (name: string) => d.all().find((n) => n.props.onClick && (n.props.accessibilityLabel as string | undefined)?.startsWith(name));
const on = () => d.all().filter((n) => n.props.accessibilityRole === 'radio' && n.props.accessibilityState?.checked).map((n) => (n.props.accessibilityLabel as string).split(',')[0]).filter((n) => n !== 'Medium' && n !== 'Dim');
const press = async (name: string) => {
  await tap(button(name));
  await settle();
};
const show = async (item = FILM) => {
  mockSnap.queue.entries = [{ item }];
  d = await draw(<SubtitlesSheet visible item={item} onClose={() => undefined} />, { height: 900, width: 411 });
  await settle();
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockWindow = { width: 411, height: 900, scale: 3, fontScale: 1 };
  Object.assign(mockSnap, { profile: profile(), caption: 'auto', captionOffsetMs: 0, tv: { name: 'TV', target: { kind: 'cast' }, capabilities: { subtitles: 'styled' } } });
  mockSmb.mockResolvedValue([]);
  mockCues.mockResolvedValue([{ start: 0, end: 1, text: 'x' }]);
});
afterEach(async () => {
  await d?.unmount();
  jest.useRealTimers();
});

it('names of tracks', () => {
  const all = [track(1, { language: 'eng' }), track(2, { language: 'spa', name: 'Latin America' }), track(3, { language: 'es' }), track(4), track(5, { name: 'Commentary' }), track(6, { language: 'pt-BR' })];
  expect(all.map((x, i) => trackName(x, i, all))).toEqual(['English', 'Spanish · Latin America', 'Spanish · Track 3', 'Track 4', 'Commentary', 'Portuguese (BR)']);
});

it('what "auto" means is the same as in the preparer', () => {
  const file: SubtitleFile = { uri: 'u', name: 'f.srt', nearby: true, byItself: true };
  expect(activeCaption('auto', profile(track(3)), [file])).toEqual({ on: 'track', index: 3 });
  expect(activeCaption('auto', profile(track(3), track(4)), [file])).toEqual({ on: 'file', uri: 'u' });
  expect(activeCaption('auto', profile(track(3), track(4)), [{ ...file, byItself: false }])).toEqual({ on: 'off' });
  expect(activeCaption('auto', profile(track(3, { text: false })), [])).toEqual({ on: 'off' });
  expect(activeCaption('off', profile(track(3)), [file])).toEqual({ on: 'off' });
});

it('offsets', () => expect([500, -1500, 0, 60_000].map(offsetText)).toEqual(['+0.5 s', '−1.5 s', '0 s', '+60 s']));

it('tracks: the one that is on, pictures that cannot be sent; choosing and "Off"', async () => {
  mockSnap.profile = profile(track(1, { language: 'en' }), track(2, { language: 'es', codec: 'pgs', text: false }), track(3, { codec: 'stpp', text: false }));
  await show();
  expect(on()).toEqual(['English']);
  expect(words()).toContain('Picture subtitles can’t be sent to the TV.');
  expect(words()).toContain('This subtitle format isn’t supported yet.');
  await press('Off');
  expect(mockCast.setCaption).toHaveBeenCalledWith('off');
  await press('English');
  expect(mockCast.setCaption).toHaveBeenCalledWith({ source: 'embedded', index: 1 });
});

it('still reading, then nothing inside; a reading that never ends stops waiting', async () => {
  mockSnap.profile = null;
  await show();
  expect(words()).not.toContain('No subtitles in this video.');
  await settle(20_000);
  expect(words()).toContain('No subtitles in this video.');
  expect(button('Timing')).toBeUndefined();
});

it('a file next to the video on the NAS is on by itself', async () => {
  mockSmb.mockResolvedValue([{ uri: 'smb://a', name: 'Family film 2025.en.srt', mime: '', language: 'en' }, { uri: 'smb://b', name: 'Family film 2025.director.srt', mime: '' }]);
  await show(NAS);
  expect(on()).toEqual(['Family film 2025.en.srt']);
  expect(words()).toContain('Found next to the video');
});

it('"Choose file…": read first; a bad one is told and not sent; a good one stays in the list', async () => {
  await show();
  mockPick.mockResolvedValue({ assets: [{ uri: 'file:///c/a.srt', name: 'a.srt' }] });
  mockCues.mockResolvedValueOnce([]);
  await press('Choose file…');
  expect(words()).toContain('This subtitle file can’t be read.');
  mockCues.mockResolvedValueOnce([]);
  mockPick.mockResolvedValueOnce({ assets: [{ uri: 'file:///c/a.ass', name: 'a.ass' }] });
  await press('Choose file…');
  expect(words()).toContain('This subtitle format isn’t supported yet.');
  expect(mockCast.setCaption).not.toHaveBeenCalled();
  await press('Choose file…');
  expect(mockCast.setCaption).toHaveBeenCalledWith({ source: 'file', uri: 'file:///c/a.srt', name: 'a.srt' });
  mockPick.mockResolvedValueOnce({ canceled: true, assets: null });
  await press('Choose file…');
  expect(mockCast.setCaption).toHaveBeenCalledTimes(1);
  await d.unmount();
  await show();
  expect(button('a.srt')).toBeTruthy();
});

it('the preview shows the mockup\'s sample line, and "Choose file…" is a button that looks like an action', async () => {
  mockSnap.caption = { source: 'embedded', index: 0 };
  mockSnap.profile = profile(track(0, { language: 'eng' }));
  await show();
  expect(words()).toContain('Look, the tide is coming in!');
  const choose = d.all().find((n) => n.props.accessibilityRole === 'button' && n.props.accessibilityLabel === 'Choose file…');
  expect(choose).toBeTruthy();
  expect(choose?.props.accessibilityState?.checked).toBeUndefined();
});

it('timing: many presses are sent once; closed early, the last one still counts', async () => {
  mockSnap.profile = profile(track(1, { language: 'en' }));
  await show();
  for (let i = 0; i < 3; i++) await tap(button('Timing: Later'));
  expect(words()).toContain('+1.5 s');
  expect(mockCast.setCaptionOffset).not.toHaveBeenCalled();
  await settle(900);
  expect(mockCast.setCaptionOffset.mock.calls).toEqual([[1500]]);
  await tap(button('Timing: Earlier'));
  await d.unmount();
  expect(mockCast.setCaptionOffset.mock.calls[1]).toEqual([-500]);
});

it('look: for Cast and browser; a DLNA TV draws them its own way, and says so', async () => {
  mockSnap.profile = profile(track(1, { language: 'en' }));
  await show();
  await press('Large');
  expect(mockCast.setSubtitleStyle).toHaveBeenCalledWith({ size: 'large', background: 'dim' });
  await d.unmount();
  mockSnap.tv = { name: 'TV', target: { kind: 'dlna' }, capabilities: { subtitles: 'plain' } };
  await show();
  expect(words()).toContain('Some TVs ignore subtitles sent this way.');
  expect(button('Large')).toBeUndefined();
});

it.each([[320, 2], [411, 1], [411, 2], [1280, 1]])('%p dp, text × %p: 48 dp', async (width, fontScale) => {
  mockWindow = { width, height: 900, scale: 3, fontScale };
  mockSnap.profile = profile(track(1, { language: 'en' }));
  await show();
  const all = d.all().filter((n) => typeof n.props.onClick === 'function' && n.props.accessible !== false);
  expect(all.length).toBeGreaterThan(8);
  for (const b of all) {
    const s = flat(b.props.style);
    expect({ name: b.props.accessibilityLabel, high: (s.height ?? s.minHeight) >= HIT }).toMatchObject({ name: expect.any(String), high: true });
  }
});
