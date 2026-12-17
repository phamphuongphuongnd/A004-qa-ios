/** S-17: what can be chosen, and which one is on. Without drawing. */
import { db, getNetworkFolder } from '@/db';
import { t } from '@/i18n';
import { languageTag } from '@/media/languages';
import { loadSubtitleFile } from '@/media/subtitles';
import type { MediaItem, MediaProfile, SubtitleTrackInfo } from '@/media/types';
import { mediaServers } from '@/sources/mediaServer';
import { smb } from '@/sources/smb';
import type { CaptionChoice } from '@/state';

export interface SubtitleFile {
  uri: string;
  name: string;
  /** Found next to the video, not picked by hand. */
  nearby: boolean;
  /** Turns on by itself (src/sources/networkItems.ts). */
  byItself?: boolean;
}

const LANGUAGES: Record<string, string> = {
  ar: 'Arabic', bg: 'Bulgarian', bn: 'Bengali', ca: 'Catalan', cs: 'Czech', da: 'Danish', de: 'German', el: 'Greek', en: 'English', es: 'Spanish', et: 'Estonian', fa: 'Persian',
  fi: 'Finnish', fr: 'French', he: 'Hebrew', hi: 'Hindi', hr: 'Croatian', hu: 'Hungarian', id: 'Indonesian', it: 'Italian', ja: 'Japanese', ko: 'Korean', lt: 'Lithuanian',
  lv: 'Latvian', ms: 'Malay', nb: 'Norwegian', nl: 'Dutch', no: 'Norwegian', pl: 'Polish', pt: 'Portuguese', ro: 'Romanian', ru: 'Russian', sk: 'Slovak', sl: 'Slovenian',
  sr: 'Serbian', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese', zh: 'Chinese',
};
/** "English", "Portuguese (BR)"; the name the file gives it; "Track 2". Two alike are told apart by that name. */
export function trackName(track: SubtitleTrackInfo, at: number, all: readonly SubtitleTrackInfo[]): string {
  const [base, region] = languageTag(track.language)?.split('-') ?? [];
  const language = base && LANGUAGES[base];
  const own = track.name?.trim();
  if (!language) return own || t('player:s17.track', { n: at + 1 });
  const full = region ? `${language} (${region})` : language;
  const twins = all.filter((x) => languageTag(x.language) === languageTag(track.language)).length > 1;
  if (!twins) return full;
  return own && own !== full ? `${full} · ${own}` : `${full} · ${t('player:s17.track', { n: at + 1 })}`;
}

/** Why a track cannot be chosen (docs/lanes/L1.md: `stpp` = TTML, the rest are pictures). null = it can. */
export const whyNotTrack = (track: SubtitleTrackInfo): string | null =>
  track.text ? null : track.codec === 'stpp' ? t('player:s17.unsupported') : t('player:s17.pictureNote');

export type ActiveCaption = { on: 'off' } | { on: 'track'; index: number } | { on: 'file'; uri: string };
/** 'auto' said plainly, by the rule of src/media/preparer.ts: the only text track inside, else the file that fits. */
export function activeCaption(choice: CaptionChoice, profile: MediaProfile | null, files: readonly SubtitleFile[]): ActiveCaption {
  if (choice === 'off') return { on: 'off' };
  if (choice !== 'auto') return choice.source === 'embedded' ? { on: 'track', index: choice.index } : { on: 'file', uri: choice.uri };
  const inside = profile?.subtitles.filter((s) => s.text) ?? [];
  if (inside.length === 1) return { on: 'track', index: inside[0]!.index };
  const file = files.find((f) => f.byItself);
  return file ? { on: 'file', uri: file.uri } : { on: 'off' };
}

const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase();
/** Where the folder can be read: network folders and media servers. Nothing found, or the server is off: an empty list. */
export async function filesNextTo(item: MediaItem, signal: AbortSignal): Promise<SubtitleFile[]> {
  try {
    if (item.source === 'smb') {
      const folder = item.sourceId ? getNetworkFolder(db, item.sourceId) : null;
      if (!folder) return [];
      const found = await smb.subtitles(folder, item);
      const first = found.find((s) => s.language !== undefined || stem(s.name) === stem(item.name));
      return found.map((s) => ({ uri: s.uri, name: s.name, nearby: true, byItself: s === first }));
    }
    if (item.source === 'mediaServer') {
      const server = await mediaServers.open({ id: item.sourceId ?? '', name: '', descriptionUrl: '' }, signal);
      return (await server.subtitles(item, signal)).map((s, i) => ({ uri: s.uri, name: s.name, nearby: true, byItself: i === 0 }));
    }
  } catch {
    // The film goes on without them.
  }
  return [];
}

/** Known formats TVBeam does not turn into what a TV reads. */
const OTHER_FORMATS = /\.(ass|ssa|sub|idx|sup|ttml|dfxp|xml|smi|sbv|lrc)$/i;
/** Read before it is sent: null = fine, else what to say. */
export async function whyNotFile(uri: string, name: string): Promise<string | null> {
  const cues = await loadSubtitleFile(uri, name).catch(() => []);
  if (cues.length) return null;
  return OTHER_FORMATS.test(name) ? t('player:s17.unsupported') : t('player:s17.unreadable');
}

/** +500 → "+0.5 s", −1500 → "−1.5 s", 0 → "0 s". */
export const offsetText = (ms: number): string => t('player:s17.offset', { seconds: `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${Math.abs(ms) / 1000}` });
export const MAX_OFFSET = 60_000;
