/** Builds tiny films byte by byte for the tests: only headers and subtitles, no pictures. */
type Part = number | string | Uint8Array | number[];
export const bytes = (...parts: Part[]): Uint8Array => {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === 'number') out.push(p);
    else if (typeof p === 'string') for (const v of Buffer.from(p, 'utf8')) out.push(v);
    else for (const v of p) out.push(v);
  }
  return Uint8Array.from(out);
};
export const be = (value: number, size: number) => Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** (size - 1 - i)) % 256);
const join = (parts: Uint8Array[]) => Uint8Array.from(Buffer.concat(parts));
const zeros = (n: number) => new Uint8Array(n);

// ---------------------------------------------------------------- MP4

export const box = (type: string, ...parts: Part[]) => {
  const body = bytes(...parts);
  return bytes(be(body.length + 8, 4), type, body);
};

export interface Mp4TrackSpec {
  handler: string;
  entry: Uint8Array;
  language?: string;
  /** Matrix a, b, c, d. */
  matrix?: readonly [number, number, number, number];
  delayMs?: number;
  chapters?: number[];
  samples?: { data: Uint8Array; duration: number }[];
}
export const videoEntry = (type: string, width: number, height: number) => box(type, zeros(24), be(width, 2), be(height, 2), zeros(50));
export const audioEntry = (type: string, channels: number, ...extra: Uint8Array[]) => box(type, zeros(16), be(channels, 2), zeros(10), ...extra);
export const esds = (objectType: number) => box('esds', be(0, 4), 3, 0x80, 0x80, 0x80, 25, 0, 1, 0, 4, 17, objectType, zeros(16));
export const tx3g = (text: string) => {
  const b = bytes(text);
  return bytes(be(b.length, 2), b);
};

/** `moovLast` puts the index behind the media, as phones do. */
export function mp4(brand: string, tracks: Mp4TrackSpec[], { moovLast = false, durationMs = 90_000 } = {}): Uint8Array {
  const ftyp = box('ftyp', brand, be(0, 4), brand);
  const media = join(tracks.flatMap((t) => t.samples ?? []).map((s) => s.data));
  const mdat = bytes(be(1, 4), 'mdat', be(media.length + 16, 8), media); // 64-bit size
  const index = (first: number) => {
    let at = first;
    return box(
      'moov',
      box('mvhd', be(0, 4), zeros(8), be(1000, 4), be(durationMs, 4), zeros(80)),
      ...tracks.map((t, i) => {
        const samples = t.samples ?? [];
        const offsets = samples.map((s) => ((at += s.data.length), at - s.data.length));
        const language = (t.language ?? 'und').split('').reduce((n, c) => n * 32 + c.charCodeAt(0) - 0x60, 0);
        const [a, b, c, d] = t.matrix ?? [1, 0, 0, 1];
        const matrix = [a, b, 0, c, d, 0, 0, 0].flatMap((v) => be((v * 65536) >>> 0, 4)).concat(be(0x40000000, 4));
        const edit = box('elst', be(0, 4), be(2, 4), be(t.delayMs ?? 0, 4), be(0xffffffff, 4), be(65536, 4), zeros(12));
        const tables = [
          box('stsd', be(0, 4), be(1, 4), t.entry),
          box('stts', be(0, 4), be(samples.length, 4), ...samples.map((s) => bytes(be(1, 4), be(s.duration, 4)))),
          box('stsc', be(0, 4), be(1, 4), be(1, 4), be(1, 4), be(1, 4)),
          box('stsz', be(0, 4), be(0, 4), be(samples.length, 4), ...samples.map((s) => be(s.data.length, 4))),
          box('stco', be(0, 4), be(samples.length, 4), ...offsets.map((o) => be(o, 4))),
        ];
        return box(
          'trak',
          box('tkhd', be(0, 4), zeros(8), be(i + 1, 4), zeros(24), matrix, zeros(8)),
          ...(t.delayMs ? [box('edts', edit)] : []),
          ...(t.chapters ? [box('tref', box('chap', ...t.chapters.map((id) => be(id, 4))))] : []),
          box(
            'mdia',
            box('mdhd', be(0, 4), zeros(8), be(1000, 4), be(durationMs, 4), be(language, 2), zeros(2)),
            box('hdlr', be(0, 4), zeros(4), t.handler, zeros(13)),
            box('minf', box('stbl', ...tables)),
          ),
        );
      }),
    );
  };
  if (moovLast) return join([ftyp, mdat, index(ftyp.length + 16)]);
  return join([ftyp, index(ftyp.length + index(0).length + 16), mdat]);
}

// ---------------------------------------------------------------- Matroska

export const el = (id: number, ...parts: Part[]) => {
  const body = bytes(...parts);
  const idLength = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  return bytes(be(id, idLength), 0x08, be(body.length, 4), body); // 5-byte size
};
const float64 = (v: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return b;
};

export interface MkvTrackSpec {
  type: 1 | 2 | 17;
  codec: string;
  language?: string;
  name?: string;
  size?: readonly [number, number];
  channels?: number;
  roll?: number;
  compression?: 'zlib' | Uint8Array;
}
export interface MkvBlock {
  track: number;
  at: number;
  duration?: number;
  data: Uint8Array;
}
export interface MkvOptions {
  docType?: string;
  cues?: 'none' | 'full' | 'old';
  tracksLast?: boolean;
  unknownSizes?: boolean;
}

const trackEntry = (t: MkvTrackSpec, i: number) => {
  const parts = [el(0xd7, i + 1), el(0x83, t.type), el(0x86, t.codec)];
  if (t.language) parts.push(el(0x22b59c, t.language));
  if (t.name) parts.push(el(0x536e, t.name));
  if (t.size) {
    const roll = t.roll ? [el(0x7670, el(0x7675, float64(t.roll)))] : [];
    parts.push(el(0xe0, el(0xb0, be(t.size[0], 2)), el(0xba, be(t.size[1], 2)), ...roll));
  }
  if (t.channels) parts.push(el(0xe1, el(0x9f, t.channels)));
  if (t.compression) {
    const how = t.compression === 'zlib' ? [] : [el(0x4254, 3), el(0x4255, t.compression)];
    parts.push(el(0x6d80, el(0x6240, el(0x5034, ...how))));
  }
  return el(0xae, ...parts);
};

export function mkv(tracks: MkvTrackSpec[], clusters: MkvBlock[][], options: MkvOptions = {}): Uint8Array {
  const { docType = 'matroska', cues = 'none', tracksLast = false, unknownSizes = false } = options;
  const info = el(0x1549a966, el(0x2ad7b1, be(1_000_000, 3)), el(0x4489, float64(90_000)));
  const entries = el(0x1654ae6b, ...tracks.map(trackEntry));
  const index: { block: MkvBlock; cluster: number; relative: number }[] = [];
  const bodies = clusters.map((blocks, cluster) => {
    const clock = blocks[0]!.at;
    const parts = [el(0xe7, be(clock, 4))];
    for (const b of blocks) {
      index.push({ block: b, cluster, relative: parts.reduce((n, p) => n + p.length, 0) });
      const data = bytes(0x80 | b.track, be((b.at - clock) & 0xffff, 2), 0, b.data);
      parts.push(b.duration === undefined ? el(0xa3, data) : el(0xa0, el(0xa1, data), el(0x9b, be(b.duration, 2))));
    }
    const body = join(parts);
    return unknownSizes ? bytes(be(0x1f43b675, 4), 0xff, body) : el(0x1f43b675, body);
  });
  const seek = (cuesAt: number, tracksAt: number) =>
    el(
      0x114d9b74,
      el(0x4dbb, el(0x53ab, be(0x1c53bb6b, 4)), el(0x53ac, be(cuesAt, 4))),
      el(0x4dbb, el(0x53ab, be(0x1654ae6b, 4)), el(0x53ac, be(tracksAt, 4))),
    );
  let at = seek(0, 0).length + info.length + (tracksLast ? 0 : entries.length);
  const starts = bodies.map((b) => ((at += b.length), at - b.length));
  const points = index.map(({ block, cluster, relative }) => {
    const full = cues === 'full' ? [el(0xf0, be(relative, 4)), ...(block.duration ? [el(0xb2, be(block.duration, 2))] : [])] : [];
    return el(0xbb, el(0xb3, be(block.at, 4)), el(0xb7, el(0xf7, block.track), el(0xf1, be(starts[cluster]!, 4)), ...full));
  });
  const cueList = cues === 'none' ? zeros(0) : el(0x1c53bb6b, ...points);
  const first = seek(cues === 'none' ? 0xffffff : at, at + cueList.length);
  const segment = join([first, info, tracksLast ? zeros(0) : entries, ...bodies, cueList, tracksLast ? entries : zeros(0)]);
  const header = el(0x1a45dfa3, el(0x4282, docType));
  const body = unknownSizes ? bytes(be(0x18538067, 4), 0x01, new Array<number>(7).fill(255), segment) : el(0x18538067, segment);
  return bytes(header, body);
}
