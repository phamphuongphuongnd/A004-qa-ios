import type { ServedFile } from '@/server/types';
import { MediaError, type CaptionChoice, type PrepareRequest } from '@/state/ports';
import type { TargetKind } from '@/targets/types';
import { createMediaPreparer, type PreparerDeps } from '../preparer';
import { audioEntry, bytes, esds, mkv, mp4, videoEntry, type MkvTrackSpec } from '../testing/build';
import type { MediaItem } from '../types';

const mockFiles = new Map<string, Uint8Array | 'gone' | 'off'>();
/** Pictures the phone cannot decode. */
const mockBroken = new Set<string>();
let mockOpens = 0;
let mockHold: Promise<void> | null = null;
let mockStrictRange = false;
const mockDeleted: string[] = [];
jest.mock('expo', () => ({
  requireNativeModule: () => {
    const open = new Map<number, Uint8Array>();
    return {
      open: async (uri: string) => {
        const file = mockFiles.get(uri) ?? 'gone';
        if (typeof file === 'string') throw Object.assign(new Error(file), { code: file === 'gone' ? 'ERR_FILE_GONE' : 'ERR_FILE_READ' });
        open.set(++mockOpens, file);
        return { id: mockOpens, size: file.length };
      },
      read: async (id: number, p: number, n: number) => {
        if (p > 3000) await mockHold;
        const file = open.get(id)!;
        // Like Kodi's media server: 416 (read as the end) for a Range running past the end.
        if (mockStrictRange && p + n > file.length) return new Uint8Array(0);
        return file.subarray(p, p + n);
      },
      close: async () => undefined,
      renderPhoto: async (uri: string, name: string) => {
        if (mockBroken.has(uri)) throw Object.assign(new Error('Not a picture'), { code: 'ERR_FILE_READ' });
        return { uri: `file:///cache/tv-photos/${name}.jpg`, width: 1440, height: 1080 };
      },
    };
  },
}));
jest.mock('expo-file-system', () => {
  class Node {
    path: string;
    exists = true;
    constructor(...parts: string[]) {
      this.path = parts.join('/');
    }
    delete() {
      mockDeleted.push(this.path);
    }
  }
  return { File: Node, Directory: Node, Paths: { cache: 'cache' } };
});

const SRT = bytes('1\n00:00:01,000 --> 00:00:02,000\nfrom the file\n');
const film = (subtitles: MkvTrackSpec[]) => {
  const video: MkvTrackSpec = { type: 1, codec: 'V_MPEG4/ISO/AVC', size: [1280, 720] };
  const blocks = [
    { track: 1, at: 0, data: new Uint8Array(4000) },
    ...subtitles.map((_, i) => ({ track: i + 2, at: 1000, duration: 1000, data: bytes(`inside ${i}`) })),
  ];
  return mkv([video, ...subtitles], [blocks]);
};
const text = { type: 17 as const, codec: 'S_TEXT/UTF8', language: 'vie' };

function setup(deps: Partial<PreparerDeps> = {}) {
  const served = new Map<string, ServedFile>();
  let n = 0;
  const headersFor = jest.fn((kind: TargetKind, _media: string, caption?: string) =>
    kind === 'dlna' ? { 'transferMode.dlna.org': 'Streaming', ...(caption && { 'CaptionInfo.sec': caption }) } : undefined,
  );
  const preparer = createMediaPreparer({
    server: {
      publish: (f) => {
        served.set(`http://tv/${++n}/${f.fileName}`, f);
        return `http://tv/${n}/${f.fileName}`;
      },
      unpublish: (url) => void served.delete(url),
    },
    resolveSource: async (item) => item,
    headersFor,
    ...deps,
  });
  return { preparer, served, headersFor };
}
const item = (name: string, more: Partial<MediaItem> = {}): MediaItem => ({ key: `library:${name}`, kind: 'video', source: 'library', uri: `content://${name}`, name, ...more });
const request = (i: MediaItem, caption: CaptionChoice = 'auto', targetKind: TargetKind = 'cast', more: Partial<PrepareRequest> = {}): PrepareRequest => ({
  item: i,
  targetKind,
  capabilities: { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'styled', rotateVideo: false },
  rotation: 0,
  photoQuality: 'standard',
  caption,
  captionOffsetMs: 0,
  subtitleStyle: { size: 'medium', background: 'dim' },
  ...more,
});
const go = () => new AbortController().signal;

beforeEach(() => {
  mockFiles.clear();
  mockBroken.clear();
  mockFiles.set('content://beach.mp4', mp4('isom', [{ handler: 'vide', entry: videoEntry('avc1', 640, 360) }, { handler: 'soun', entry: audioEntry('mp4a', 2, esds(0x40)) }]));
  mockFiles.set('content://one.mkv', film([text]));
  mockFiles.set('content://two.mkv', film([text, { ...text, language: 'eng' }]));
  mockFiles.set('content://film.srt', SRT);
  mockDeleted.length = 0;
  mockHold = null;
  mockStrictRange = false;
});

describe('check', () => {
  it('the table for films, always good for photos', async () => {
    const { preparer } = setup();
    expect(await preparer.check(item('beach.mp4'), go())).toMatchObject({ verdict: 'good', formatKey: 'mp4/h264/aac' });
    expect(await preparer.check(item('one.mkv'), go())).toMatchObject({ verdict: 'mayNotPlay', reasons: ['container'] });
    expect((await preparer.check(item('x.heic', { kind: 'photo' }), go())).verdict).toBe('good');
  });

  it('gone, unreachable, unreadable and protected are told apart', async () => {
    const { preparer } = setup();
    mockFiles.set('content://nas.mkv', 'off');
    const code = (i: MediaItem) => preparer.check(i, go()).then(() => 'ok', (e: MediaError) => [e instanceof MediaError, e.code]);
    expect(await code(item('missing.mp4'))).toEqual([true, 'notFound']);
    expect(await code(item('nas.mkv', { source: 'smb' }))).toEqual([true, 'offline']);
    expect(await code(item('nas.mkv'))).toEqual([true, 'unreadable']);
    expect(await code(item('beach.mp4', { locked: true }))).toEqual([true, 'unreadable']);
    mockFiles.set('content://old.m4p', mp4('M4P ', [{ handler: 'soun', entry: audioEntry('drms', 2) }]));
    expect(await code(item('old.m4p', { kind: 'audio' }))).toEqual([true, 'unreadable']);
  });

  it('network items are brought up to date first; failing that is "offline" or "not found"', async () => {
    const fresh = jest.fn(async (i: MediaItem) => ({ ...i, uri: 'content://beach.mp4' }));
    const stale = item('old link', { source: 'mediaServer' });
    expect((await setup({ resolveSource: fresh }).preparer.check(stale, go())).verdict).toBe('good');
    const off = setup({ resolveSource: async () => Promise.reject(new Error('no answer')) }).preparer;
    await expect(off.check(stale, go())).rejects.toMatchObject({ code: 'offline' });
    const gone = setup({ resolveSource: async () => Promise.reject(new MediaError('notFound')) }).preparer;
    await expect(gone.prepare(request(stale), go())).rejects.toMatchObject({ code: 'notFound' });
  });

  it('a phone video on a media server that refuses Ranges past the end is still read (Q1-01)', async () => {
    const { preparer } = setup();
    const tracks = [{ handler: 'vide', entry: videoEntry('avc1', 640, 360) }, { handler: 'soun', entry: audioEntry('mp4a', 2, esds(0x40)) }];
    mockFiles.set('http://kodi/clip.mp4', mp4('isom', tracks, { moovLast: true }));
    mockStrictRange = true;
    const clip = item('clip.mp4', { source: 'mediaServer', uri: 'http://kodi/clip.mp4' });
    expect(await preparer.check(clip, go())).toMatchObject({ verdict: 'good', reasons: [], formatKey: 'mp4/h264/aac' });
  });
});

describe('prepare', () => {
  it.each([
    ['a broken photo on a NAS that answers', 'answers', 'smb', 'unreadable'],
    ['a NAS that is off', 'off', 'smb', 'offline'],
    ['a broken photo on the phone', 'answers', 'library', 'unreadable'],
  ] as const)('%s', async (_, nas, source, expected) => {
    mockFiles.set('content://broken.heic', nas === 'answers' ? new Uint8Array(10) : nas);
    mockBroken.add('content://broken.heic');
    const { preparer, served } = setup();
    await expect(preparer.prepare(request(item('broken.heic', { kind: 'photo', source })), go())).rejects.toMatchObject({ code: expected });
    expect(served.size).toBe(0);
  });

  it('a film: published as it is, gone after release', async () => {
    const { preparer, served } = setup();
    const p = await preparer.prepare(request(item('beach.mp4', { sizeBytes: 77 })), go());
    expect(p).toMatchObject({ url: 'http://tv/1/beach.mp4', mime: 'video/mp4', durationMs: 90_000 });
    expect(p.caption).toBeUndefined();
    expect(served.get(p.url)).toEqual({ mime: 'video/mp4', fileName: 'beach.mp4', body: { uri: 'content://beach.mp4', sizeBytes: 77 }, headers: undefined });
    p.release();
    p.release();
    expect(served.size).toBe(0);
  });

  it('a photo: JPEG copy with the turn, deleted on release; a track: with its cover', async () => {
    const { preparer, served } = setup();
    const photo = await preparer.prepare(request(item('a.heic', { kind: 'photo' }), 'auto', 'dlna', { rotation: 90 }), go());
    expect(photo).toMatchObject({ mime: 'image/jpeg', url: 'http://tv/1/a.jpg' });
    expect(served.get(photo.url)!.headers).toEqual({ 'transferMode.dlna.org': 'Streaming' });
    mockDeleted.length = 0;
    photo.release();
    expect(mockDeleted).toHaveLength(1);
    mockFiles.set('content://t.mp3', bytes('ID3', new Uint8Array(50)));
    const bare = await preparer.prepare(request(item('t.mp3', { kind: 'audio', thumbUri: 'content://cover' })), go());
    expect(bare.posterUrl).toBeUndefined(); // the album has no cover
    bare.release();
    mockFiles.set('content://cover', bytes('jpeg'));
    const track = await preparer.prepare(request(item('t.mp3', { kind: 'audio', thumbUri: 'content://cover' })), go());
    expect(served.get(track.posterUrl!)!.body).toEqual({ uri: 'content://cover' });
    track.release();
    expect(served.size).toBe(0);
  });

  it('the only subtitle inside starts by itself: WebVTT for Cast, SRT for DLNA with its address in the header', async () => {
    const { preparer, served } = setup();
    const cast = await preparer.prepare(request(item('one.mkv'), 'auto', 'cast', { captionOffsetMs: 500 }), go());
    expect(cast.caption).toMatchObject({ mime: 'text/vtt', language: 'vi', style: { size: 'medium' } });
    expect(served.get(cast.caption!.url)!.body).toEqual({ text: 'WEBVTT\n\n00:00:01.500 --> 00:00:02.500\ninside 0\n' });
    const dlna = await preparer.prepare(request(item('one.mkv'), 'auto', 'dlna'), go());
    expect(dlna.caption!.url).toMatch(/one\.srt$/);
    expect(served.get(dlna.url)!.headers).toMatchObject({ 'CaptionInfo.sec': dlna.caption!.url });
  });

  it('two inside: none by itself, unless a file lies next to the film; the chosen one; a picked file; off', async () => {
    const i = item('two.mkv');
    const words = async (s: ReturnType<typeof setup>, choice: CaptionChoice) => {
      const p = await s.preparer.prepare(request(i, choice), go());
      const body = p.caption && s.served.get(p.caption.url)!.body;
      return body && 'text' in body ? body.text.split('\n').slice(3).join() : undefined;
    };
    const s = setup();
    expect(await words(s, 'auto')).toBeUndefined();
    expect(await words(s, { source: 'embedded', index: 2 })).toBe('inside 1,');
    expect(await words(s, { source: 'file', uri: 'content://film.srt', name: 'film.srt' })).toBe('from the file,');
    expect(await words(s, { source: 'file', uri: 'content://lost.srt', name: 'lost.srt' })).toBeUndefined(); // the film still starts
    expect(await words(s, 'off')).toBeUndefined();
    const beside = setup({ findSubtitleFile: async () => ({ uri: 'content://film.srt', name: 'film.srt' }) });
    expect(await words(beside, 'auto')).toBe('from the file,');
  });

  it('a TV without subtitles and AirPlay get none; AirPlay needs no server', async () => {
    const { preparer, served, headersFor } = setup();
    const none = request(item('one.mkv'));
    expect((await preparer.prepare({ ...none, capabilities: { ...none.capabilities, subtitles: 'none' } }, go())).caption).toBeUndefined();
    served.clear();
    expect(await preparer.prepare(request(item('one.mkv'), 'auto', 'airplay'), go())).toMatchObject({ url: '', durationMs: 90_000 });
    expect(served.size).toBe(0);
    expect(headersFor).toHaveBeenCalledTimes(1);
  });

  it('cancelled half way: rejects at once and leaves nothing behind', async () => {
    const { preparer, served } = setup();
    let free = () => {};
    mockHold = new Promise((r) => (free = r));
    const stop = new AbortController();
    const work = preparer.prepare(request(item('one.mkv')), stop.signal);
    await new Promise(setImmediate);
    stop.abort(new Error('next item'));
    await expect(work).rejects.toThrow('next item');
    free();
    await new Promise((r) => setTimeout(r, 20));
    expect(served.size).toBe(0);
  });

  it('a slow film starts without its subtitles; they are there the next time', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const { preparer } = setup();
      await preparer.check(item('one.mkv'), go());
      let free = () => {};
      mockHold = new Promise((r) => (free = r));
      const work = preparer.prepare(request(item('one.mkv')), go());
      for (let i = 0; i < 20; i++) await new Promise(setImmediate);
      jest.advanceTimersByTime(6_000);
      expect((await work).caption).toBeUndefined();
      free();
      for (let i = 0; i < 20; i++) await new Promise(setImmediate);
      expect((await preparer.prepare(request(item('one.mkv')), go())).caption).toBeDefined();
    } finally {
      jest.useRealTimers();
    }
  });
});
