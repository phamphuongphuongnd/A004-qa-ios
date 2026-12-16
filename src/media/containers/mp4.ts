/** MP4 / MOV / M4A / 3GP (ISO 14496-12): what is inside, and text subtitle samples. Reads headers, never the film. */
import { languageTag } from '../languages';
import { ascii, i32, mapLimited, u16, u32, u64, WindowReader, type ByteReader } from '../reader';
import type { RawCue } from '../subtitles/cues';
import { decodeUtf8OrUtf16 } from '../subtitles/encoding';
import type { MediaProfile } from '../types';

interface Box {
  type: string;
  /** First byte after the header. */
  body: number;
  end: number;
}

export interface Mp4Track {
  kind: 'video' | 'audio' | 'subtitle' | 'other';
  id: number;
  codec: string;
  width?: number;
  height?: number;
  rotation?: number;
  channels?: number;
  language?: string;
  name?: string;
  timescale: number;
  /** Seconds the track starts later than the film (edit list). */
  delay: number;
  stbl?: Box;
  chapters: number[];
}

const VIDEO: Record<string, string> = {
  avc1: 'h264', avc3: 'h264', hvc1: 'hevc', hev1: 'hevc', dvh1: 'hevc', dvhe: 'hevc', av01: 'av1', vp08: 'vp8', vp09: 'vp9',
  'mjp2': 'mjpeg', mjpa: 'mjpeg', mjpb: 'mjpeg', jpeg: 'mjpeg', s263: 'h263', h263: 'h263', apch: 'prores', apcn: 'prores', apcs: 'prores',
  apco: 'prores', ap4h: 'prores', ap4x: 'prores', xvid: 'mpeg4', divx: 'mpeg4', encv: 'protected', drmi: 'protected',
};
const AUDIO: Record<string, string> = {
  'ac-3': 'ac3', 'ec-3': 'eac3', dtsc: 'dts', dtsh: 'dts', dtsl: 'dts', dtse: 'dts', dtsx: 'dts', mlpa: 'truehd', alac: 'alac', flac: 'flac',
  opus: 'opus', '.mp3': 'mp3', lpcm: 'pcm', ipcm: 'pcm', fpcm: 'pcm', sowt: 'pcm', twos: 'pcm', in24: 'pcm', in32: 'pcm', fl32: 'pcm', 'raw ': 'pcm',
  samr: 'amr', sawb: 'amr', enca: 'protected', drms: 'protected',
};
/** Object type in `esds`. */
const ESDS: Record<number, string> = {
  0x20: 'mpeg4', 0x21: 'h264', 0x23: 'hevc', 0x40: 'aac', 0x60: 'mpeg2', 0x61: 'mpeg2', 0x62: 'mpeg2', 0x63: 'mpeg2', 0x64: 'mpeg2', 0x65: 'mpeg2',
  0x66: 'aac', 0x67: 'aac', 0x68: 'aac', 0x69: 'mp3', 0x6a: 'mpeg1', 0x6b: 'mp3', 0xa5: 'ac3', 0xa6: 'eac3', 0xa9: 'dts',
};

async function box(r: WindowReader, at: number, limit: number): Promise<Box | null> {
  if (at + 8 > limit) return null;
  const h = await r.get(at, 16);
  if (h.length < 8) return null;
  let size = u32(h, 0);
  let header = 8;
  if (size === 1) {
    size = u64(h, 8);
    header = 16;
  } else if (size === 0) size = limit - at; // "to the end of the file"
  if (size < header) return null;
  return { type: ascii(h, 4, 4), body: at + header, end: Math.min(at + size, limit) };
}

async function children(r: WindowReader, from: number, end: number): Promise<Box[]> {
  const found: Box[] = [];
  for (let at = from; ; ) {
    const b = await box(r, at, end);
    if (!b) return found;
    found.push(b);
    at = b.end;
  }
}

const inside = async (r: WindowReader, parent: Box | undefined, type: string) =>
  parent && (await children(r, parent.body, parent.end)).find((b) => b.type === type);

export interface Mp4File {
  container: string;
  durationMs?: number;
  tracks: Mp4Track[];
}

export async function readMp4(reader: ByteReader): Promise<Mp4File | null> {
  const r = new WindowReader(reader);
  const limit = r.size >= 0 ? r.size : Number.MAX_SAFE_INTEGER;
  let brand = '';
  let moov: Box | undefined;
  for (let at = 0, n = 0; n < 1000; n++) {
    const b = await box(r, at, limit);
    if (!b) break;
    if (b.type === 'ftyp') brand = ascii(await r.get(b.body, 4), 0, 4);
    if (b.type === 'moov') {
      moov = b;
      break;
    }
    at = b.end;
  }
  if (!moov) return null;
  const top = await children(r, moov.body, moov.end);
  const head = top.find((b) => b.type === 'mvhd');
  let movieScale = 1000;
  let durationMs: number | undefined;
  if (head) {
    const h = await r.get(head.body, 32);
    const long = h[0] === 1;
    movieScale = u32(h, long ? 20 : 12) || 1000;
    const duration = long ? u64(h, 24) : u32(h, 16);
    if (duration > 0 && duration < 0xffffffff) durationMs = Math.round((duration * 1000) / movieScale);
  }
  const tracks: Mp4Track[] = [];
  for (const b of top) if (b.type === 'trak') tracks.push(await readTrack(r, b, movieScale));
  const chapters = new Set(tracks.flatMap((t) => t.chapters));
  for (const t of tracks) if (chapters.has(t.id)) t.kind = 'other'; // chapter titles look like subtitles
  const video = tracks.some((t) => t.kind === 'video');
  const container = /^qt/.test(brand) || !brand ? 'mov' : /^3g/.test(brand) ? '3gp' : video ? 'mp4' : 'm4a';
  return { container, durationMs, tracks };
}

async function readTrack(r: WindowReader, trak: Box, movieScale: number): Promise<Mp4Track> {
  const track: Mp4Track = { kind: 'other', id: 0, codec: 'unknown', timescale: 1000, delay: 0, chapters: [] };
  const parts = await children(r, trak.body, trak.end);
  const part = (type: string) => parts.find((b) => b.type === type);
  const tkhd = part('tkhd');
  if (tkhd) {
    const h = await r.get(tkhd.body, 96);
    const long = h[0] === 1 ? 12 : 0;
    track.id = u32(h, long ? 20 : 12);
    const m = 40 + long;
    const degrees = Math.round((Math.atan2(i32(h, m + 4), i32(h, m)) * 180) / Math.PI);
    if (degrees % 90 === 0) track.rotation = (degrees + 360) % 360;
  }
  const edit = await inside(r, part('edts'), 'elst');
  if (edit) {
    const h = await r.get(edit.body, 28);
    const long = h[0] === 1;
    const empty = long ? u64(h, 16) > 2 ** 53 : u32(h, 12) === 0xffffffff;
    if (u32(h, 4) > 0 && empty) track.delay = (long ? u64(h, 8) : u32(h, 8)) / movieScale;
  }
  const tref = part('tref');
  if (tref) {
    for (const b of await children(r, tref.body, tref.end)) {
      if (b.type !== 'chap') continue;
      const ids = await r.get(b.body, b.end - b.body);
      for (let i = 0; i + 4 <= ids.length; i += 4) track.chapters.push(u32(ids, i));
    }
  }
  const mdia = part('mdia');
  const mdhd = await inside(r, mdia, 'mdhd');
  if (mdhd) {
    const h = await r.get(mdhd.body, 36);
    const long = h[0] === 1;
    track.timescale = u32(h, long ? 20 : 12) || 1000;
    const packed = u16(h, long ? 32 : 20);
    if (packed >= 0x400) {
      track.language = languageTag(String.fromCharCode(...[10, 5, 0].map((s) => ((packed >> s) & 31) + 0x60)));
    }
  }
  const elng = await inside(r, mdia, 'elng');
  if (elng) track.language = languageTag(ascii(await r.get(elng.body, elng.end - elng.body), 4, 32).split('\0')[0]) ?? track.language;
  const hdlr = await inside(r, mdia, 'hdlr');
  const handler = hdlr ? ascii(await r.get(hdlr.body, 12), 8, 4) : '';
  const stbl = await inside(r, await inside(r, mdia, 'minf'), 'stbl');
  const stsd = await inside(r, stbl, 'stsd');
  track.stbl = stbl;
  const entry = stsd && (await box(r, stsd.body + 8, stsd.end));
  if (!entry) return track;
  const type = entry.type.toLowerCase();
  const fixed = await r.get(entry.body, 36);
  if (handler === 'vide') {
    track.kind = 'video';
    track.width = u16(fixed, 24) || undefined;
    track.height = u16(fixed, 26) || undefined;
    track.codec = VIDEO[type] ?? (type === 'mp4v' ? await esds(r, entry) : type.trim());
  } else if (handler === 'soun') {
    track.kind = 'audio';
    track.channels = u16(fixed, 16) || undefined;
    track.codec = AUDIO[type] ?? (type === 'mp4a' ? await esds(r, entry) : type.trim());
  } else if (['sbtl', 'text', 'subt', 'subp', 'clcp'].includes(handler)) {
    track.kind = 'subtitle';
    track.codec = type.trim();
  }
  return track;
}

/** Finds `esds` (QuickTime hides it in `wave`) and returns the codec of its DecoderConfig. */
async function esds(r: WindowReader, entry: Box): Promise<string> {
  const b = Uint8Array.from(await r.get(entry.body, Math.min(entry.end - entry.body, 4096)));
  for (let i = 0; i + 8 < b.length; i++) {
    if (b[i] !== 0x65 || ascii(b, i, 4) !== 'esds') continue;
    let at = i + 8;
    const tag = () => {
      const t = b[at++];
      while ((b[at]! & 0x80) !== 0 && at < b.length) at++;
      at++;
      return t;
    };
    if (tag() !== 3) break;
    const flags = b[at + 2]!;
    at += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + b[at + 3]! : 0) + (flags & 0x20 ? 2 : 0);
    if (tag() !== 4) break;
    return ESDS[b[at]!] ?? `mp4-${b[at]!.toString(16)}`;
  }
  return entry.type === 'mp4a' ? 'aac' : 'mpeg4';
}

const TEXT = new Set(['tx3g', 'text', 'wvtt']);

export function mp4Profile(file: Mp4File): MediaProfile {
  const video = file.tracks.find((t) => t.kind === 'video');
  return {
    container: file.container,
    videoCodec: video?.codec,
    width: video?.width,
    height: video?.height,
    rotation: video?.rotation,
    durationMs: file.durationMs,
    audio: file.tracks.filter((t) => t.kind === 'audio').map((t) => ({ codec: t.codec, language: t.language, channels: t.channels })),
    subtitles: file.tracks.flatMap((t, index) =>
      t.kind === 'subtitle' ? [{ index, codec: t.codec, language: t.language, text: TEXT.has(t.codec) }] : [],
    ),
  };
}

// ---------------------------------------------------------------- subtitle samples

async function table(r: ByteReader, stbl: Box, type: string): Promise<Uint8Array | null> {
  const b = await inside(new WindowReader(r, 4096), stbl, type);
  return b ? r.read(b.body, b.end - b.body) : null;
}

/** `index` = position in `tracks`, as given in the profile. */
export async function readMp4Subtitles(reader: ByteReader, file: Mp4File, index: number, signal?: AbortSignal): Promise<RawCue[]> {
  const track = file.tracks[index];
  if (!track?.stbl || !TEXT.has(track.codec)) throw new Error('not a text subtitle track');
  const { stbl } = track;
  const [stts, stsz, stsc, stco, co64] = [
    await table(reader, stbl, 'stts'),
    await table(reader, stbl, 'stsz'),
    await table(reader, stbl, 'stsc'),
    await table(reader, stbl, 'stco'),
    await table(reader, stbl, 'co64'),
  ];
  const chunks = co64 ?? stco;
  if (!stts || !stsz || !stsc || !chunks) return [];
  const count = u32(stsz, 8);
  const same = u32(stsz, 4);
  const samples: { at: number; size: number; start: number; duration: number }[] = [];
  let runs = 0;
  let left = 0;
  let duration = 0;
  let clock = 0;
  let rule = 0;
  for (let chunk = 1; chunk <= u32(chunks, 4) && samples.length < count; chunk++) {
    while (rule + 1 < u32(stsc, 4) && u32(stsc, 8 + (rule + 1) * 12) <= chunk) rule++;
    let at = co64 ? u64(chunks, 8 + (chunk - 1) * 8) : u32(chunks, 8 + (chunk - 1) * 4);
    for (let n = u32(stsc, 12 + rule * 12); n > 0 && samples.length < count; n--) {
      while (left === 0 && runs < u32(stts, 4)) {
        left = u32(stts, 8 + runs * 8);
        duration = u32(stts, 12 + runs * 8);
        runs++;
      }
      const size = same || u32(stsz, 12 + samples.length * 4);
      samples.push({ at, size, start: clock, duration });
      at += size;
      clock += duration;
      left--;
    }
  }
  const real = samples.filter((s) => s.size > 2);
  const bodies = await mapLimited(real, 8, (s) => {
    signal?.throwIfAborted();
    return reader.read(s.at, s.size);
  });
  const ms = (ticks: number) => Math.round((ticks / track.timescale + track.delay) * 1000);
  return real.flatMap((s, i) => {
    const text = track.codec === 'wvtt' ? wvttText(bodies[i]!) : decodeUtf8OrUtf16(bodies[i]!.subarray(2, 2 + u16(bodies[i]!, 0)));
    return text.trim() ? [{ startMs: ms(s.start), endMs: ms(s.start + s.duration), text }] : [];
  });
}

/** A WebVTT sample is a list of `vttc` boxes, each with a `payl`. */
function wvttText(b: Uint8Array): string {
  const lines: string[] = [];
  for (let at = 0; at + 8 <= b.length; at += Math.max(8, u32(b, at))) {
    if (ascii(b, at + 4, 4) !== 'vttc') continue;
    const end = Math.min(at + u32(b, at), b.length);
    for (let p = at + 8; p + 8 <= end; p += Math.max(8, u32(b, p))) {
      if (ascii(b, p + 4, 4) === 'payl') lines.push(decodeUtf8OrUtf16(b.subarray(p + 8, p + u32(b, p))));
    }
  }
  return lines.join('\n');
}
