import type { MediaItem, MediaKind } from '@/media/types';
import type { DidlObject, DidlRes } from '@/net/upnp/didlParse';
import { sameSubnet, urlParts } from '@/net/upnp/url';

/** Where the phone and the server are, to pick the address both can use. */
export interface Place {
  serverId: string;
  serverHost: string;
  phoneIp?: string;
  prefix?: number;
}

const KIND_OF_CLASS: [RegExp, MediaKind][] = [
  [/^object\.item\.imageItem/i, 'photo'],
  [/^object\.item\.videoItem/i, 'video'],
  [/^object\.item\.audioItem/i, 'audio'],
];
const KIND_OF_MIME: Record<string, MediaKind> = { image: 'photo', video: 'video', audio: 'audio' };
const kindOfMime = (mime: string): MediaKind | undefined =>
  mime === 'application/ogg' ? 'audio' : KIND_OF_MIME[mime.split('/')[0]];

const isThumb = (r: DidlRes) => /DLNA\.ORG_PN=(?:JPEG|PNG)_(?:TN|SM)\b/i.test(r.info.extra);
/** Made by the server on the fly: no length, no seeking. */
const isConverted = (r: DidlRes) => /DLNA\.ORG_CI=1/i.test(r.info.extra);

function reach(url: string, place: Place): number {
  const host = urlParts(url)?.host ?? '';
  if (host === place.serverHost) return 2;
  return place.phoneIp && sameSubnet(host, place.phoneIp, place.prefix) ? 1 : 0;
}

/**
 * A server with several network cards lists every file once per card, VPN included: take the address that answered us or
 * one in the phone's subnet; among those the original file, in its largest size.
 */
export function chooseRes(res: DidlRes[], place: Place): DidlRes | undefined {
  const rank = (r: DidlRes) => [
    reach(r.url, place),
    isConverted(r) ? 0 : 1,
    isThumb(r) ? 0 : 1,
    (r.width ?? 0) * (r.height ?? 0),
    r.sizeBytes ?? 0,
  ];
  let best: DidlRes | undefined;
  let top: number[] = [];
  for (const r of res) {
    const k = rank(r);
    const i = best ? k.findIndex((v, j) => v !== top[j]) : 0;
    if (!best || (i >= 0 && k[i] > top[i])) [best, top] = [r, k];
  }
  return best;
}

export const itemKey = (serverId: string, objectId: string) => `mediaServer:${serverId}/${objectId}`;
/** Object id out of a key made by `itemKey`. Both ids can contain anything, so the server id has to be known. */
export const objectIdOf = (item: MediaItem): string | undefined => {
  const start = `mediaServer:${item.sourceId}/`;
  return item.key.startsWith(start) ? item.key.slice(start.length) : undefined;
};

/** null = not a photo, video or track, or no link the phone can open. */
export function toMediaItem(o: DidlObject, place: Place, folder?: string): MediaItem | null {
  const ofClass = KIND_OF_CLASS.find(([re]) => re.test(o.upnpClass))?.[1];
  const media = o.res.filter((r) => kindOfMime(r.info.mime) !== undefined || (ofClass && !r.info.mime.startsWith('text/')));
  const kind = ofClass ?? (media[0] && kindOfMime(media[0].info.mime));
  if (!kind) return null;
  const res = chooseRes(media.filter((r) => (kindOfMime(r.info.mime) ?? kind) === kind), place);
  if (!res) return null;
  const thumbs = o.res.filter(isThumb).map((r) => r.url);
  if (o.albumArt && /^http:\/\//i.test(o.albumArt)) thumbs.push(o.albumArt);
  const date = o.date ? Date.parse(o.date) : NaN;
  const item: MediaItem = {
    key: itemKey(place.serverId, o.id),
    kind,
    source: 'mediaServer',
    sourceId: place.serverId,
    uri: res.url,
    name: o.title || lastSegment(res.url),
    folder,
    artist: kind === 'audio' ? o.artist : undefined,
    album: kind === 'audio' ? o.album : undefined,
    mime: res.info.mime === '*' ? undefined : res.info.mime,
    sizeBytes: res.sizeBytes,
    durationMs: res.durationMs,
    width: res.width,
    height: res.height,
    modifiedAt: Number.isNaN(date) ? undefined : date,
    thumbUri: thumbs.sort((a, b) => reach(b, place) - reach(a, place))[0],
  };
  return item;
}

export function lastSegment(url: string): string {
  const raw = url.replace(/[?#].*$/, '').split('/').pop() ?? url;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
