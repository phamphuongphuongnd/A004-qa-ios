import type { LoadRequest, SubtitleStyle } from '../types';
import type { SdkLoad, SdkTextStyle } from './sdk';

export const CAPTION_TRACK = 1;

const SCALE: Record<SubtitleStyle['size'], number> = { small: 0.75, medium: 1, large: 1.5 };
/**
 * "#RRGGBBAA". `none` is not 00000000: on Android the SDK reads 0 as "not set" and the TV then draws its own black box.
 */
const BACKGROUND: Record<SubtitleStyle['background'], string> = { none: '#00000001', dim: '#00000099', black: '#000000FF' };

export function toTextStyle(style: SubtitleStyle): SdkTextStyle {
  return {
    foregroundColor: '#FFFFFFFF',
    backgroundColor: BACKGROUND[style.background],
    // White letters on a bright scene need an outline when nothing is drawn behind them.
    edgeType: style.background === 'none' ? 'outline' : 'none',
    edgeColor: '#000000FF',
    fontScale: SCALE[style.size],
    fontGenericFamily: 'sansSerif',
    windowType: 'none',
  };
}

/** The native side asks "is the key there?", not "is it empty?". */
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const TYPES = { photo: 'photo', video: 'movie', audio: 'musicTrack' } as const;

export function toLoad(request: LoadRequest, loadId: string): SdkLoad {
  const { item, caption, posterUrl } = request;
  const photo = item.kind === 'photo';
  return {
    loadId,
    url: request.url,
    mime: request.mime,
    startMs: photo ? 0 : Math.max(0, request.startMs),
    durationMs: photo ? undefined : request.durationMs,
    metadata: defined({
      type: TYPES[item.kind],
      title: request.title,
      ...(item.kind === 'audio' ? { artist: item.artist ?? request.subtitle, albumTitle: item.album } : { subtitle: request.subtitle }),
      ...(posterUrl ? { images: [{ url: posterUrl }] } : {}),
    }),
    caption:
      caption && item.kind === 'video'
        ? {
            trackId: CAPTION_TRACK,
            url: caption.url,
            mime: caption.mime,
            // Cast refuses a subtitle track without a language; `und` = "not known" (BCP 47).
            language: caption.language ?? 'und',
            name: caption.language ?? 'Subtitles',
            style: toTextStyle(caption.style),
          }
        : undefined,
  };
}
