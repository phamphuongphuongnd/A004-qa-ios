/** Names of formats as people know them: "MOV · HEVC (H.265) · AAC" (Details, S-18, E-06). */
import type { MediaItem, MediaProfile } from './types';
import { extensionForMime, extensionOf } from './mime';

const NAMES: Record<string, string> = {
  h264: 'H.264', hevc: 'HEVC (H.265)', h263: 'H.263', av1: 'AV1', vp8: 'VP8', vp9: 'VP9', mpeg4: 'MPEG-4', mpeg2: 'MPEG-2', mpeg1: 'MPEG-1',
  mjpeg: 'Motion JPEG', prores: 'ProRes', theora: 'Theora', vc1: 'VC-1',
  ac3: 'AC-3', eac3: 'E-AC-3', truehd: 'TrueHD', opus: 'Opus', vorbis: 'Vorbis', webm: 'WebM',
};
const NAMELESS = new Set(['unknown', 'protected', 'vfw', '']);

/** undefined = nothing a person would recognise. */
export const codecName = (codec: string | undefined): string | undefined =>
  codec === undefined || NAMELESS.has(codec) ? undefined : (NAMES[codec] ?? codec.toUpperCase());

/** Without a profile (photos, a file that cannot be read) only the kind of file: "HEIC". */
export function formatName(item: Pick<MediaItem, 'name' | 'mime'>, profile: MediaProfile | null): string {
  const file = codecName(profile?.container) ?? codecName(extensionOf(item.name)) ?? codecName(item.mime && extensionForMime(item.mime));
  const parts = [file, codecName(profile?.videoCodec), codecName(profile?.audio[0]?.codec)].filter((p): p is string => !!p);
  return [...new Set(parts)].join(' · ');
}
