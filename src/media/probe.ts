/**
 * What is in a file: container, codecs, sound and subtitle tracks. Read from the file itself, the same way on both
 * systems: MediaExtractor leaves out the tracks the phone cannot decode (DTS, subtitles) and iOS does not open MKV at all.
 */
import { mkvProfile, readMkv } from './containers/mkv';
import { mp4Profile, readMp4 } from './containers/mp4';
import { readOther } from './containers/others';
import { ascii, u32, withReader, type ByteReader } from './reader';
import type { MediaProfile } from './types';

const MP4_START = new Set(['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'pnot']);

/** null = not a format TVBeam knows. Rejects only when the file cannot be read. */
export async function probe(reader: ByteReader): Promise<MediaProfile | null> {
  const start = Uint8Array.from(await reader.read(0, 12));
  if (u32(start, 0) === 0x1a45dfa3) {
    const file = await readMkv(reader);
    return file && mkvProfile(file);
  }
  if (MP4_START.has(ascii(start, 4, 4))) {
    const file = await readMp4(reader);
    return file && mp4Profile(file);
  }
  return readOther(reader);
}

export const probeMedia = (uri: string): Promise<MediaProfile | null> => withReader(uri, probe);
