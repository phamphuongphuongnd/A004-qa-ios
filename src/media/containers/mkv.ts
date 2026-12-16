/** Matroska / WebM (RFC 9559): what is inside, and text subtitle blocks. */
import { inflate } from '../inflate';
import { languageTag } from '../languages';
import { mapLimited, WindowReader, type ByteReader } from '../reader';
import type { RawCue } from '../subtitles/cues';
import { assText, decodeUtf8OrUtf16 } from '../subtitles/encoding';
import type { MediaProfile } from '../types';

const ID = {
  ebml: 0x1a45dfa3, docType: 0x4282, segment: 0x18538067, seekHead: 0x114d9b74, seek: 0x4dbb, seekId: 0x53ab, seekPosition: 0x53ac,
  info: 0x1549a966, timestampScale: 0x2ad7b1, duration: 0x4489, tracks: 0x1654ae6b, entry: 0xae, number: 0xd7, type: 0x83, codec: 0x86,
  language: 0x22b59c, languageTag: 0x22b59d, name: 0x536e, video: 0xe0, width: 0xb0, height: 0xba, projection: 0x7670, roll: 0x7675,
  audio: 0xe1, channels: 0x9f, encodings: 0x6d80, encoding: 0x6240, compression: 0x5034, algorithm: 0x4254, settings: 0x4255,
  encryption: 0x5035, cues: 0x1c53bb6b, cuePoint: 0xbb, cueTime: 0xb3, cuePositions: 0xb7, cueTrack: 0xf7, cueCluster: 0xf1,
  cueRelative: 0xf0, cueDuration: 0xb2, cluster: 0x1f43b675, timestamp: 0xe7, simpleBlock: 0xa3, group: 0xa0, block: 0xa1, blockDuration: 0x9b,
} as const;

interface Element {
  id: number;
  body: number;
  /** -1 = unknown size (live recordings). */
  size: number;
}

export interface MkvTrack {
  number: number;
  kind: 'video' | 'audio' | 'subtitle' | 'other';
  codecId: string;
  language?: string;
  name?: string;
  width?: number;
  height?: number;
  rotation?: number;
  channels?: number;
  /** How its blocks are packed; `unsupported` = encrypted or an old algorithm. */
  packing?: { kind: 'zlib' } | { kind: 'prefix'; bytes: Uint8Array } | { kind: 'unsupported' };
}

export interface MkvFile {
  container: 'mkv' | 'webm';
  /** Nanoseconds per tick. */
  scale: number;
  durationMs?: number;
  tracks: MkvTrack[];
  segment: number;
  segmentEnd: number;
  cues?: number;
  firstCluster?: number;
}

/** Element header inside `b` at `at`: [id, size, header length], or null when it is cut off or not EBML. */
function header(b: Uint8Array, at: number): [number, number, number] | null {
  const first = b[at];
  if (!first) return null;
  const idLength = Math.clz32(first) - 23;
  if (idLength > 4 || at + idLength >= b.length) return null;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + b[at + i]!;
  const s = b[at + idLength]!;
  if (s === 0) return null;
  const sizeLength = Math.clz32(s) - 23;
  if (at + idLength + sizeLength > b.length) return null;
  let size = s & (0xff >> sizeLength);
  let unknown = size === 0xff >> sizeLength;
  for (let i = 1; i < sizeLength; i++) {
    const v = b[at + idLength + i]!;
    if (v !== 0xff) unknown = false;
    size = size * 256 + v;
  }
  return [id, unknown ? -1 : size, idLength + sizeLength];
}

async function element(r: WindowReader, at: number): Promise<Element | null> {
  const h = header(await r.get(at, 12), 0);
  return h && { id: h[0], size: h[1], body: at + h[2] };
}

/** All direct children of an element that is already in memory. */
function* parse(b: Uint8Array): Generator<[id: number, data: Uint8Array]> {
  for (let at = 0; at < b.length; ) {
    const h = header(b, at);
    if (!h || h[1] < 0) return;
    const from = at + h[2];
    yield [h[0], b.subarray(from, from + h[1])];
    at = from + h[1];
  }
}

const uint = (b: Uint8Array) => b.reduce((n, v) => n * 256 + v, 0);
const float = (b: Uint8Array) => {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  return b.length === 4 ? v.getFloat32(0) : b.length === 8 ? v.getFloat64(0) : 0;
};
const text = (b: Uint8Array) => decodeUtf8OrUtf16(b).replace(/\0+$/, '');

export async function readMkv(reader: ByteReader): Promise<MkvFile | null> {
  const r = new WindowReader(reader);
  const ebml = await element(r, 0);
  if (ebml?.id !== ID.ebml || ebml.size < 0) return null;
  let webm = false;
  for (const [id, data] of parse(await r.get(ebml.body, ebml.size))) if (id === ID.docType) webm = text(data) === 'webm';
  const segment = await element(r, ebml.body + ebml.size);
  if (segment?.id !== ID.segment) return null;
  const fileEnd = r.size >= 0 ? r.size : Number.MAX_SAFE_INTEGER;
  const file: MkvFile = {
    container: webm ? 'webm' : 'mkv',
    scale: 1_000_000,
    tracks: [],
    segment: segment.body,
    segmentEnd: segment.size < 0 ? fileEnd : Math.min(segment.body + segment.size, fileEnd),
  };
  let duration = 0;
  let info = false;
  let tracks = false;
  const places = new Map<number, number>();
  const take = async (e: Element) => {
    if (e.id === ID.seekHead) {
      for (const [id, seek] of parse(await reader.read(e.body, e.size))) {
        if (id !== ID.seek) continue;
        const parts = new Map(parse(seek));
        const target = parts.get(ID.seekId);
        const position = parts.get(ID.seekPosition);
        if (target && position) places.set(uint(target), file.segment + uint(position));
      }
    } else if (e.id === ID.info) {
      info = true;
      for (const [id, data] of parse(await reader.read(e.body, e.size))) {
        if (id === ID.timestampScale) file.scale = uint(data) || 1_000_000;
        if (id === ID.duration) duration = float(data);
      }
    } else if (e.id === ID.tracks) {
      tracks = true;
      for (const [id, data] of parse(await reader.read(e.body, e.size))) if (id === ID.entry) file.tracks.push(track(data));
    }
  };
  for (let at = file.segment; at < file.segmentEnd; ) {
    const e = await element(r, at);
    if (!e) break;
    if (e.id === ID.cluster) {
      file.firstCluster = at;
      break;
    }
    if (e.size < 0) break;
    await take(e);
    if (e.id === ID.cues) file.cues = at;
    at = e.body + e.size;
  }
  // What was not before the first cluster: the index says where it is.
  for (const id of [...(info ? [] : [ID.info]), ...(tracks ? [] : [ID.tracks])]) {
    const at = places.get(id);
    const e = at === undefined ? null : await element(r, at);
    if (e?.id === id && e.size >= 0) await take(e);
  }
  file.cues ??= places.get(ID.cues);
  if (duration > 0) file.durationMs = Math.round((duration * file.scale) / 1e6);
  return file.tracks.length ? file : null;
}

function track(entry: Uint8Array): MkvTrack {
  const t: MkvTrack = { number: 0, kind: 'other', codecId: '' };
  // The standard's default when the language is left out is English, and muxers do leave it out for English.
  let language: string | undefined = 'eng';
  let tag: string | undefined;
  for (const [id, data] of parse(entry)) {
    if (id === ID.number) t.number = uint(data);
    else if (id === ID.type) t.kind = { 1: 'video' as const, 2: 'audio' as const, 17: 'subtitle' as const }[uint(data)] ?? 'other';
    else if (id === ID.codec) t.codecId = text(data);
    else if (id === ID.language) language = text(data);
    else if (id === ID.languageTag) tag = text(data);
    else if (id === ID.name) t.name = text(data) || undefined;
    else if (id === ID.video) {
      for (const [v, value] of parse(data)) {
        if (v === ID.width) t.width = uint(value);
        if (v === ID.height) t.height = uint(value);
        if (v === ID.projection) {
          const roll = [...parse(value)].find(([p]) => p === ID.roll);
          // Matroska turns counter-clockwise; everything here counts clockwise.
          if (roll) t.rotation = (360 - Math.round(float(roll[1])) + 360) % 360;
        }
      }
    } else if (id === ID.audio) {
      for (const [a, value] of parse(data)) if (a === ID.channels) t.channels = uint(value);
    } else if (id === ID.encodings) {
      for (const [e, encoding] of parse(data)) {
        if (e !== ID.encoding) continue;
        const parts = new Map(parse(encoding));
        const compression = new Map(parse(parts.get(ID.compression) ?? new Uint8Array(0)));
        const algorithm = uint(compression.get(ID.algorithm) ?? new Uint8Array(1));
        if (parts.has(ID.encryption)) t.packing = { kind: 'unsupported' };
        else if (algorithm === 0) t.packing = { kind: 'zlib' };
        else if (algorithm === 3) t.packing = { kind: 'prefix', bytes: compression.get(ID.settings) ?? new Uint8Array(0) };
        else t.packing = { kind: 'unsupported' };
      }
    }
  }
  t.language = languageTag(tag ?? language);
  return t;
}

const CODECS: [prefix: string, codec: string][] = [
  ['V_MPEG4/ISO/AVC', 'h264'], ['V_MPEGH/ISO/HEVC', 'hevc'], ['V_AV1', 'av1'], ['V_VP8', 'vp8'], ['V_VP9', 'vp9'], ['V_MPEG4', 'mpeg4'],
  ['V_MPEG2', 'mpeg2'], ['V_MPEG1', 'mpeg1'], ['V_MJPEG', 'mjpeg'], ['V_THEORA', 'theora'], ['V_PRORES', 'prores'], ['V_MS/VFW', 'vfw'],
  ['A_AAC', 'aac'], ['A_MPEG/L3', 'mp3'], ['A_MPEG/L2', 'mp2'], ['A_AC3', 'ac3'], ['A_EAC3', 'eac3'], ['A_DTS', 'dts'], ['A_TRUEHD', 'truehd'],
  ['A_MLP', 'truehd'], ['A_FLAC', 'flac'], ['A_ALAC', 'alac'], ['A_OPUS', 'opus'], ['A_VORBIS', 'vorbis'], ['A_PCM', 'pcm'],
  ['S_TEXT/UTF8', 'srt'], ['S_TEXT/ASS', 'ass'], ['S_TEXT/SSA', 'ass'], ['S_ASS', 'ass'], ['S_SSA', 'ass'], ['S_TEXT/WEBVTT', 'vtt'],
  ['D_WEBVTT', 'vtt'], ['S_HDMV/PGS', 'pgs'], ['S_VOBSUB', 'vobsub'], ['S_DVBSUB', 'dvbsub'], ['S_HDMV/TEXTST', 'textst'],
];
const codecOf = (id: string) => CODECS.find(([prefix]) => id.startsWith(prefix))?.[1] ?? id.toLowerCase();
const TEXT = new Set(['srt', 'ass', 'vtt']);

export function mkvProfile(file: MkvFile): MediaProfile {
  const video = file.tracks.find((t) => t.kind === 'video');
  return {
    container: file.container,
    videoCodec: video && codecOf(video.codecId),
    width: video?.width,
    height: video?.height,
    rotation: video && (video.rotation ?? 0),
    durationMs: file.durationMs,
    audio: file.tracks.filter((t) => t.kind === 'audio').map((t) => ({ codec: codecOf(t.codecId), language: t.language, channels: t.channels })),
    subtitles: file.tracks.flatMap((t, index) => {
      if (t.kind !== 'subtitle') return [];
      const codec = codecOf(t.codecId);
      return [{ index, codec, language: t.language, name: t.name, text: TEXT.has(codec) && t.packing?.kind !== 'unsupported' }];
    }),
  };
}

// ---------------------------------------------------------------- subtitle blocks

interface Found {
  start: number;
  duration?: number;
  data: Uint8Array;
}

/** [track number, ticks after the cluster, payload] of a Block or SimpleBlock. */
function block(b: Uint8Array): [number, number, Uint8Array] | null {
  const length = b[0] ? Math.clz32(b[0]) - 23 : 9;
  if (b.length < length + 3 || length > 4) return null;
  let number = b[0]! & (0xff >> length);
  for (let i = 1; i < length; i++) number = number * 256 + b[i]!;
  const relative = (((b[length]! << 8) | b[length + 1]!) << 16) >> 16;
  return [number, relative, b.subarray(length + 3)];
}

/**
 * Uses the film's own index when it lists the subtitles (a few thousand small reads); without one the whole film is
 * walked through, which takes as long as reading it. `onProgress` gets 0…1.
 */
export async function readMkvSubtitles(
  reader: ByteReader,
  file: MkvFile,
  index: number,
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<RawCue[]> {
  const t = file.tracks[index];
  const codec = t && codecOf(t.codecId);
  if (!t || !codec || !TEXT.has(codec) || t.packing?.kind === 'unsupported') throw new Error('not a text subtitle track');
  const found = (await fromIndex(reader, file, t.number, options.signal)) ?? (await fromWalk(reader, file, t.number, options));
  const ms = (ticks: number) => Math.round((ticks * file.scale) / 1e6);
  found.sort((a, b) => a.start - b.start);
  return found.flatMap((f, i) => {
    let data = f.data;
    if (t.packing?.kind === 'zlib') data = inflate(data);
    else if (t.packing?.kind === 'prefix') data = Uint8Array.from([...t.packing.bytes, ...data]);
    const raw = text(data);
    const words = codec === 'ass' ? assText(raw) : t.codecId.startsWith('D_WEBVTT') ? raw.split('\n').slice(2).join('\n') : raw;
    if (!words.trim()) return [];
    // No duration: until the next one, at most 5 s.
    const next = found[i + 1]?.start;
    const end = f.duration !== undefined ? ms(f.start + f.duration) : Math.min(ms(f.start) + 5000, next === undefined ? Infinity : ms(next));
    return [{ startMs: ms(f.start), endMs: end, text: words }];
  });
}

async function fromIndex(reader: ByteReader, file: MkvFile, trackNumber: number, signal?: AbortSignal): Promise<Found[] | null> {
  if (file.cues === undefined) return null;
  const e = await element(new WindowReader(reader, 64), file.cues);
  if (e?.id !== ID.cues || e.size < 0) return null;
  const places: { time: number; at: number; duration?: number; cluster: number }[] = [];
  for (const [id, point] of parse(await reader.read(e.body, e.size))) {
    if (id !== ID.cuePoint) continue;
    let time = 0;
    for (const [part, data] of parse(point)) {
      if (part === ID.cueTime) time = uint(data);
      if (part !== ID.cuePositions) continue;
      const p = new Map(parse(data));
      if (uint(p.get(ID.cueTrack) ?? new Uint8Array(0)) !== trackNumber) continue;
      const cluster = p.get(ID.cueCluster);
      const relative = p.get(ID.cueRelative);
      if (!cluster || !relative) return null; // an old muxer: the index only says which cluster
      const duration = p.get(ID.cueDuration);
      places.push({ time, cluster: file.segment + uint(cluster), at: uint(relative), duration: duration && uint(duration) });
    }
  }
  if (!places.length) return null;
  const bodies = new Map<number, number>();
  for (const cluster of new Set(places.map((p) => p.cluster))) bodies.set(cluster, -1);
  await mapLimited([...bodies.keys()], 8, async (cluster) => {
    signal?.throwIfAborted();
    const c = header(await reader.read(cluster, 12), 0);
    if (c?.[0] === ID.cluster) bodies.set(cluster, cluster + c[2]);
  });
  if ([...bodies.values()].includes(-1)) return null; // the index is wrong: walk
  const found = await mapLimited(places, 8, async (p): Promise<Found | null> => {
    signal?.throwIfAborted();
    const at = bodies.get(p.cluster)! + p.at;
    let b = await reader.read(at, 1024);
    const h = header(b, 0);
    if (!h || h[1] < 0 || h[1] > 1 << 20) return null;
    if (h[1] + h[2] > b.length) b = await reader.read(at, h[1] + h[2]);
    const body = b.subarray(h[2], h[2] + h[1]);
    if (h[0] === ID.simpleBlock) {
      const parsed = block(body);
      return parsed?.[0] === trackNumber ? { start: p.time, duration: p.duration, data: parsed[2] } : null;
    }
    if (h[0] !== ID.group) return null;
    const parts = new Map(parse(body));
    const parsed = block(parts.get(ID.block) ?? new Uint8Array(0));
    const duration = parts.get(ID.blockDuration);
    return parsed?.[0] === trackNumber ? { start: p.time, duration: duration ? uint(duration) : p.duration, data: parsed[2] } : null;
  });
  return found.includes(null) ? null : (found as Found[]);
}

async function fromWalk(
  reader: ByteReader,
  file: MkvFile,
  trackNumber: number,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number) => void },
): Promise<Found[]> {
  const r = new WindowReader(reader, 1024 * 1024);
  const found: Found[] = [];
  let clock = 0;
  let last: Found | null = null;
  let percent = -1;
  for (let at = file.firstCluster ?? file.segment; at < file.segmentEnd; ) {
    signal?.throwIfAborted();
    const e = await element(r, at);
    if (!e) break;
    const now = Math.floor((at * 100) / file.segmentEnd);
    if (now !== percent) onProgress?.((percent = now) / 100);
    if (e.id === ID.cluster || e.id === ID.group) {
      last = null;
      at = e.body; // step in
      continue;
    }
    if (e.size < 0) break;
    if (e.id === ID.timestamp) clock = uint(await r.get(e.body, e.size));
    else if (e.id === ID.simpleBlock || e.id === ID.block) {
      // The first bytes say whose block it is: films are mostly video, which is skipped unread.
      const head = block(await r.get(e.body, Math.min(8, e.size)));
      if (head?.[0] === trackNumber) {
        const whole = block(Uint8Array.from(await r.get(e.body, e.size)))!;
        last = { start: clock + whole[1], data: whole[2] };
        found.push(last);
      }
    } else if (e.id === ID.blockDuration && last) last.duration = uint(await r.get(e.body, e.size));
    at = e.body + e.size;
  }
  return found;
}
