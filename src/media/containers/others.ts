/** Everything that is neither MP4 nor Matroska: recognised by its first bytes; MPEG-TS also by what it carries. */
import { ascii, u16, u32, type ByteReader } from '../reader';
import type { MediaProfile } from '../types';

const only = (container: string, codec?: string): MediaProfile => ({ container, audio: codec ? [{ codec }] : [], subtitles: [] });

export async function readOther(reader: ByteReader): Promise<MediaProfile | null> {
  let b = await reader.read(0, 4096);
  const id3 = ascii(b, 0, 3) === 'ID3';
  if (id3) {
    // A tag (with the cover) can be megabytes long and stands before MP3, but also before AAC and FLAC.
    const size = [6, 7, 8, 9].reduce((n, i) => n * 128 + (b[i]! & 0x7f), 0);
    b = await reader.read(10 + size + (b[5]! & 0x10 ? 10 : 0), 4096);
  }
  const four = ascii(b, 0, 4);
  if (four === 'RIFF') {
    const form = ascii(b, 8, 4);
    if (form === 'AVI ') return only('avi');
    if (form !== 'WAVE') return null;
    for (let at = 12; at + 10 < b.length; at += 8 + le32(b, at + 4) + (le32(b, at + 4) % 2)) {
      if (ascii(b, at, 4) === 'fmt ') return only('wav', { 0x50: 'mp2', 0x55: 'mp3', 0x2000: 'ac3', 0x2001: 'dts' }[b[at + 8]! | (b[at + 9]! << 8)] ?? 'pcm');
    }
    return only('wav', 'pcm');
  }
  if (u32(b, 0) === 0x3026b275) return only('wmv');
  if (ascii(b, 0, 3) === 'FLV') return only('flv');
  if (four === '.RMF') return only('rm');
  if (four === 'fLaC') return only('flac', 'flac');
  if (four === 'OggS') {
    const start = ascii(b, 0, 400);
    if (start.includes('theora')) return { ...only('ogg', 'vorbis'), videoCodec: 'theora' };
    return only('ogg', start.includes('OpusHead') ? 'opus' : start.includes('FLAC') ? 'flac' : 'vorbis');
  }
  if (four === 'FORM' && /^AIF[FC]$/.test(ascii(b, 8, 4))) return only('aiff', 'pcm');
  if (ascii(b, 0, 5) === '#!AMR') return only('amr', 'amr');
  if (u16(b, 0) === 0x0b77) return only('ac3', 'ac3');
  if (u32(b, 0) === 0x7ffe8001) return only('dts', 'dts');
  if (u32(b, 0) === 0x1ba) return { ...only('mpg'), videoCodec: 'mpeg2' };
  if (u32(b, 0) === 0x1b3) return { ...only('mpg'), videoCodec: 'mpeg1' };
  for (const [packet, skip] of [[188, 0], [192, 4]] as const) {
    if ([0, 1, 2, 3].every((n) => b[skip + n * packet] === 0x47)) return transportStream(await reader.read(0, packet * 5000), packet, skip);
  }
  // MPEG audio has no signature, only a sync pattern: the next frame has to be where the first one says.
  for (let at = 0; at < Math.min(b.length - 4, 2048); at++) {
    if (b[at] !== 0xff || (b[at + 1]! & 0xe0) !== 0xe0) continue;
    const length = adts(b, at) ?? mpegFrame(b, at);
    if (!length) continue;
    const next = at + length;
    if (next + 1 >= b.length || (b[next] === 0xff && (b[next + 1]! & 0xe0) === 0xe0)) {
      return (b[at + 1]! & 0xf6) === 0xf0 ? only('aac', 'aac') : only('mp3', (b[at + 1]! & 6) === 4 ? 'mp2' : 'mp3');
    }
  }
  return id3 ? only('mp3', 'mp3') : null;
}

const le32 = (b: Uint8Array, at: number) => b[at]! + b[at + 1]! * 256 + b[at + 2]! * 65536 + b[at + 3]! * 16777216;

function adts(b: Uint8Array, at: number): number | null {
  if ((b[at + 1]! & 0xf6) !== 0xf0) return null;
  const length = ((b[at + 3]! & 3) << 11) | (b[at + 4]! << 3) | (b[at + 5]! >> 5);
  return length > 7 ? length : null;
}

const BITRATES = {
  v1l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v1l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
function mpegFrame(b: Uint8Array, at: number): number | null {
  const version = (b[at + 1]! >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layer = (b[at + 1]! >> 1) & 3; // 1 = III, 2 = II
  const rate = b[at + 2]! >> 4;
  const speed = (b[at + 2]! >> 2) & 3;
  if (version === 1 || (layer !== 1 && layer !== 2) || rate === 0 || rate === 15 || speed === 3) return null;
  const kbps = (version !== 3 ? BITRATES.v2 : layer === 1 ? BITRATES.v1l3 : BITRATES.v1l2)[rate]!;
  const hz = [44100, 48000, 32000][speed]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
  return Math.floor(((version !== 3 && layer === 1 ? 72 : 144) * kbps * 1000) / hz) + ((b[at + 2]! >> 1) & 1);
}

const STREAMS: Record<number, [kind: 'video' | 'audio', codec: string]> = {
  0x01: ['video', 'mpeg1'], 0x02: ['video', 'mpeg2'], 0x10: ['video', 'mpeg4'], 0x1b: ['video', 'h264'], 0x24: ['video', 'hevc'], 0xea: ['video', 'vc1'],
  0x03: ['audio', 'mp2'], 0x04: ['audio', 'mp2'], 0x0f: ['audio', 'aac'], 0x11: ['audio', 'aac'], 0x80: ['audio', 'pcm'], 0x81: ['audio', 'ac3'],
  0x82: ['audio', 'dts'], 0x83: ['audio', 'truehd'], 0x84: ['audio', 'eac3'], 0x85: ['audio', 'dts'], 0x86: ['audio', 'dts'], 0x87: ['audio', 'eac3'],
};
/** Descriptors that say what a "private" stream is (European TV recordings). */
const PRIVATE: Record<number, string> = { 0x6a: 'ac3', 0x7a: 'eac3', 0x7b: 'dts', 0x7c: 'aac' };

function transportStream(b: Uint8Array, packet: number, skip: number): MediaProfile {
  const profile: MediaProfile = { container: 'ts', audio: [], subtitles: [] };
  let pmt = -1;
  for (let p = skip; p + 188 <= b.length; p += packet) {
    if (b[p] !== 0x47) break;
    const pid = u16(b, p + 1) & 0x1fff;
    if (!(b[p + 1]! & 0x40) || (pid !== 0 && pid !== pmt)) continue;
    let at = p + 4 + (b[p + 3]! & 0x20 ? 1 + b[p + 4]! : 0);
    at += 1 + b[at]!; // pointer to where the table starts
    const end = Math.min(at + 3 + (u16(b, at + 1) & 0xfff) - 4, p + 188);
    if (pid === 0) {
      for (let i = at + 8; i + 4 <= end; i += 4) if (u16(b, i) !== 0) pmt = u16(b, i + 2) & 0x1fff;
      continue;
    }
    for (let i = at + 12 + (u16(b, at + 10) & 0xfff); i + 5 <= end; ) {
      const type = b[i]!;
      const info = u16(b, i + 3) & 0xfff;
      const known = STREAMS[type];
      if (known?.[0] === 'video') profile.videoCodec ??= known[1];
      else if (known) profile.audio.push({ codec: known[1] });
      else if (type === 6) {
        for (let d = i + 5; d + 2 <= i + 5 + info; d += 2 + b[d + 1]!) {
          const codec = PRIVATE[b[d]!];
          if (codec) profile.audio.push({ codec });
        }
      }
      i += 5 + info;
    }
    break;
  }
  return profile;
}
