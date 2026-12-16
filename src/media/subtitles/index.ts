/**
 * Subtitles for a film (product.md §3.5): a file next to it or picked by the user, or a text track inside it. Keep the
 * cues and call toVtt / toSrt again when the user moves the timing; nothing is read twice.
 */
import { readMkv, readMkvSubtitles } from '../containers/mkv';
import { readMp4, readMp4Subtitles } from '../containers/mp4';
import { languageInName } from '../languages';
import { mimeOf } from '../mime';
import { withReader, type ByteReader } from '../reader';
import { fromTrack, parseSubtitles, type Cue } from './cues';
import { decodeSubtitleBytes } from './encoding';

export { MAX_OFFSET_MS, toSrt, toVtt, type Cue } from './cues';

/** A subtitle file is a few hundred KB; a film renamed to .srt must not be loaded. */
const MAX_FILE = 5 * 1024 * 1024;

/** Empty = not a subtitle file. */
export function loadSubtitleFile(uri: string, name: string): Promise<Cue[]> {
  return withReader(uri, async (r) => {
    if (r.size > MAX_FILE) return [];
    return parseSubtitles(decodeSubtitleBytes(await r.read(0, r.size >= 0 ? r.size : MAX_FILE), languageInName(name)));
  });
}

/** `index` from `MediaProfile.subtitles`; only those with `text: true`. */
export function extractSubtitleTrack(
  uri: string,
  index: number,
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<Cue[]> {
  return withReader(uri, (r) => extractFrom(r, index, options));
}

export async function extractFrom(
  reader: ByteReader,
  index: number,
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<Cue[]> {
  const mkv = await readMkv(reader);
  if (mkv) return fromTrack(await readMkvSubtitles(reader, mkv, index, options));
  const mp4 = await readMp4(reader);
  if (mp4) return fromTrack(await readMp4Subtitles(reader, mp4, index, options.signal));
  return [];
}

/** After the film's name: " 2", "-2", ".2.vi"… = the next film of a series. Not "1080p", and not a year. */
const NEXT_IN_SERIES = /^[._ -]+\d{1,3}(?![^._ -])/;

const stemOf = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase();

function hasNameOf(stem: string, subtitle: string): boolean {
  const rest = subtitle.slice(stem.length);
  return subtitle.toLowerCase().startsWith(stem) && /^([._ -][^.]*)*\.\w+$/.test(rest) && !NEXT_IN_SERIES.test(rest);
}

/**
 * Files of the same folder that belong to this film: "Film.srt", "Film.en.srt", "Film (1080p).srt"; the exact name first.
 * `names` = everything in the folder, the videos too: "Film Returns.srt" goes to "Film Returns.mkv" when that is there.
 */
export function subtitleFilesFor(videoName: string, names: string[]): { name: string; language?: string }[] {
  const stem = stemOf(videoName);
  const longer = names
    .filter((n) => mimeOf(n)?.startsWith('video/'))
    .map(stemOf)
    .filter((other) => other.length > stem.length && other.startsWith(stem));
  return names
    .filter((n) => /\.(srt|vtt)$/i.test(n) && hasNameOf(stem, n) && !longer.some((other) => hasNameOf(other, n)))
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .map((name) => ({ name, language: languageInName(name) }));
}
