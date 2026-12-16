/** File extension ↔ MIME type ↔ kind. TVs decide by both, so the type sent must be the one they expect. */
import type { MediaKind } from './types';

/** First extension of a type = the one given to files that have none. */
const TYPES: [mime: string, ...extensions: string[]][] = [
  ['image/jpeg', 'jpg', 'jpeg', 'jpe'],
  ['image/png', 'png'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['image/bmp', 'bmp'],
  ['image/heic', 'heic'],
  ['image/heif', 'heif', 'hif'],
  ['image/avif', 'avif'],
  ['image/tiff', 'tif', 'tiff'],
  ['image/x-adobe-dng', 'dng'],
  ['image/x-canon-cr2', 'cr2'],
  ['image/x-nikon-nef', 'nef'],
  ['image/x-sony-arw', 'arw'],
  ['video/mp4', 'mp4', 'm4v'],
  ['video/quicktime', 'mov', 'qt'],
  ['video/x-matroska', 'mkv'],
  ['video/webm', 'webm'],
  ['video/x-msvideo', 'avi'],
  ['video/x-ms-wmv', 'wmv', 'asf'],
  ['video/x-flv', 'flv'],
  ['video/mp2t', 'ts', 'mts', 'm2ts'],
  ['video/mpeg', 'mpg', 'mpeg', 'vob'],
  ['video/3gpp', '3gp', '3g2'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'm4a', 'm4b'],
  ['audio/aac', 'aac'],
  ['audio/flac', 'flac'],
  ['audio/wav', 'wav'],
  ['audio/ogg', 'ogg', 'oga'],
  ['audio/opus', 'opus'],
  ['audio/x-ms-wma', 'wma'],
  ['audio/aiff', 'aif', 'aiff'],
  ['audio/ac3', 'ac3'],
  ['audio/amr', 'amr'],
  ['text/vtt', 'vtt'],
  ['text/srt', 'srt'],
];

/** Names phones and NAS use for the same thing. */
const ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'video/x-m4v': 'video/mp4',
  'video/avi': 'video/x-msvideo',
  'video/msvideo': 'video/x-msvideo',
  'video/mkv': 'video/x-matroska',
  'video/vnd.dlna.mpeg-tts': 'video/mp2t',
  'audio/mp3': 'audio/mpeg',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/aac-adts': 'audio/aac',
  'audio/x-flac': 'audio/flac',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'application/ogg': 'audio/ogg',
  'application/x-subrip': 'text/srt',
  'audio/x-aiff': 'audio/aiff',
};

const byExtension = new Map(TYPES.flatMap(([mime, ...exts]) => exts.map((e) => [e, mime] as const)));
const firstExtension = new Map(TYPES.map(([mime, ext]) => [mime, ext!] as const));

export function extensionOf(name: string): string {
  const match = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return match ? match[1]!.toLowerCase() : '';
}

/** Lower case, no parameters, the common spelling. */
export function normalizeMime(mime: string | null | undefined): string | undefined {
  const bare = mime?.split(';')[0]!.trim().toLowerCase();
  if (!bare || bare === 'application/octet-stream' || bare.endsWith('/*')) return undefined;
  return ALIASES[bare] ?? bare;
}

/** The provider's type when it says something useful, else the one of the file name. */
export function mimeOf(name: string, given?: string | null): string | undefined {
  return normalizeMime(given) ?? byExtension.get(extensionOf(name));
}

export function extensionForMime(mime: string): string | undefined {
  return firstExtension.get(normalizeMime(mime) ?? '');
}

/** undefined = "TVBeam can't open this type of file." */
export function kindOf(mime: string | undefined): MediaKind | undefined {
  if (mime?.startsWith('image/')) return mime.includes('svg') ? undefined : 'photo';
  if (mime?.startsWith('video/')) return 'video';
  if (mime?.startsWith('audio/')) return 'audio';
  return undefined;
}
