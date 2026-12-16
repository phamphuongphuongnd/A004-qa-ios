import type { MediaKind } from '@/media/types';
import type { ProtocolInfo } from '@/net/upnp/protocolInfo';
import { formatResDuration } from '@/net/upnp/time';
import { escapeXml } from '@/net/upnp/xml';

import type { LoadRequest } from '../types';

const CLASSES: Record<MediaKind, string> = {
  photo: 'object.item.imageItem.photo',
  video: 'object.item.videoItem',
  audio: 'object.item.audioItem.musicTrack',
};
/** OP=01: byte ranges. Flags: background transfer for photos, streaming for the rest (DLNA 1.5). */
const FEATURES = {
  photo: 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=00f00000000000000000000000000000',
  stream: 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
};
const features = (kind: MediaKind) => (kind === 'photo' ? FEATURES.photo : FEATURES.stream);

/**
 * Headers the phone's server must add to a file played by DLNA: pass as `ServedFile.headers` when publishing.
 * `captionUrl`: Samsung TVs ask for subtitles this way.
 */
export function dlnaHeaders(kind: MediaKind, captionUrl?: string): Record<string, string> {
  return {
    'transferMode.dlna.org': kind === 'photo' ? 'Interactive' : 'Streaming',
    'contentFeatures.dlna.org': features(kind),
    ...(captionUrl ? { 'CaptionInfo.sec': captionUrl } : {}),
  };
}

/** Names of the same format: a TV often accepts only the one in its own list. */
const ALIASES = [
  ['video/x-matroska', 'video/x-mkv', 'video/matroska', 'video/mkv'],
  ['video/mp4', 'video/x-m4v', 'video/m4v'],
  ['video/x-msvideo', 'video/avi', 'video/x-avi', 'video/divx'],
  ['video/mp2t', 'video/mpeg', 'video/vnd.dlna.mpeg-tts'],
  ['audio/mpeg', 'audio/mp3', 'audio/x-mp3', 'audio/mpeg3'],
  ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
  ['audio/flac', 'audio/x-flac'],
  ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
  ['image/jpeg', 'image/jpg'],
];

/** The TV's own name for `mime`, or `mime` itself when its list does not have the format (or there is no list). */
export function mimeForTv(mime: string, sink: ProtocolInfo[]): string {
  const m = mime.toLowerCase();
  const has = (x: string) => sink.some((p) => p.mime === x);
  if (has(m)) return m;
  return ALIASES.find((a) => a.includes(m))?.find(has) ?? m;
}

export type DidlLevel = 'full' | 'noCaption';

export function buildDidl(request: LoadRequest, sink: ProtocolInfo[], level: DidlLevel = 'full'): string {
  const { item, caption } = request;
  const e = escapeXml;
  // A photo is re-encoded for the TV: the size of the original would be a lie.
  const size = item.kind !== 'photo' && item.sizeBytes ? ` size="${item.sizeBytes}"` : '';
  const duration = item.kind !== 'photo' && request.durationMs ? ` duration="${formatResDuration(request.durationMs)}"` : '';
  const info = `http-get:*:${mimeForTv(request.mime, sink)}:${features(item.kind)}`;
  let more = '';
  if (item.kind === 'audio') {
    if (item.artist) more += `<dc:creator>${e(item.artist)}</dc:creator><upnp:artist>${e(item.artist)}</upnp:artist>`;
    if (item.album) more += `<upnp:album>${e(item.album)}</upnp:album>`;
  }
  if (request.posterUrl) more += `<upnp:albumArtURI>${e(request.posterUrl)}</upnp:albumArtURI>`;
  let sub = '';
  if (caption && level === 'full') {
    const type = /vtt/i.test(caption.mime) ? 'vtt' : 'srt';
    const url = e(caption.url);
    sub =
      `<res protocolInfo="http-get:*:text/${type}:*">${url}</res>` +
      `<sec:CaptionInfo sec:type="${type}">${url}</sec:CaptionInfo><sec:CaptionInfoEx sec:type="${type}">${url}</sec:CaptionInfoEx>`;
  }
  return (
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/" xmlns:sec="http://www.sec.co.kr/">' +
    `<item id="1" parentID="0" restricted="1"><dc:title>${e(request.title)}</dc:title>${more}` +
    `<upnp:class>${CLASSES[item.kind]}</upnp:class><res protocolInfo="${e(info)}"${size}${duration}>${e(request.url)}</res>${sub}</item></DIDL-Lite>`
  );
}
