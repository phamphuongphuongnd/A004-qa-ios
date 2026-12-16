import { parseProtocolInfo, type ProtocolInfo } from './protocolInfo';
import { parseUpnpTime } from './time';
import { attr, child, children, childText, parseXml, textOf, type XmlNode } from './xml';

export interface DidlRes {
  /** Exactly as the server wrote it: never re-encode. */
  url: string;
  info: ProtocolInfo;
  sizeBytes?: number;
  durationMs?: number;
  width?: number;
  height?: number;
}
export interface DidlObject {
  container: boolean;
  id: string;
  parentId: string;
  title: string;
  upnpClass: string;
  childCount?: number;
  artist?: string;
  album?: string;
  date?: string;
  albumArt?: string;
  res: DidlRes[];
  /** Subtitle links the server puts next to the video (`sec:CaptionInfoEx`, `pv:subtitleFileUri`). */
  captions: string[];
}

function count(s: string | undefined): number | undefined {
  return s && /^\d+$/.test(s) ? Number(s) : undefined;
}

function readObject(node: XmlNode, container: boolean): DidlObject | null {
  const id = attr(node, 'id');
  if (id === undefined || id === '') return null;
  const captions = [...children(node, 'CaptionInfoEx'), ...children(node, 'CaptionInfo')].map(textOf);
  const res: DidlRes[] = [];
  for (const r of children(node, 'res')) {
    const sub = attr(r, 'subtitleFileUri');
    if (sub) captions.push(sub);
    const info = parseProtocolInfo(attr(r, 'protocolInfo'));
    const url = textOf(r);
    if (!info || !/^http:\/\//i.test(url)) continue;
    const size = /^(\d+)x(\d+)$/i.exec(attr(r, 'resolution') ?? '');
    res.push({
      url,
      info,
      sizeBytes: count(attr(r, 'size')) || undefined,
      durationMs: parseUpnpTime(attr(r, 'duration')) || undefined,
      width: size ? Number(size[1]) : undefined,
      height: size ? Number(size[2]) : undefined,
    });
  }
  // Kodi writes "Unknown" for every tag it does not have.
  const known = (s: string) => (s && s !== 'Unknown' ? s : undefined);
  return {
    container,
    id,
    parentId: attr(node, 'parentID') ?? '',
    title: childText(node, 'title'),
    upnpClass: childText(node, 'class'),
    childCount: count(attr(node, 'childCount')),
    artist: known(childText(node, 'artist')) ?? known(childText(node, 'creator')),
    album: known(childText(node, 'album')),
    date: childText(node, 'date') || undefined,
    albumArt: childText(node, 'albumArtURI') || undefined,
    res,
    captions: [...new Set(captions.filter((c) => /^http:\/\//i.test(c)))],
  };
}

/** Containers first, then items, each in the server's order. Entries without an id are dropped; not DIDL = empty. */
export function parseDidl(xml: string): DidlObject[] {
  const root = child(parseXml(xml) ?? undefined, 'DIDL-Lite');
  return [
    ...children(root, 'container').map((n) => readObject(n, true)),
    ...children(root, 'item').map((n) => readObject(n, false)),
  ].filter((o): o is DidlObject => o !== null);
}
