import { kindOf, mimeOf } from '@/media/mime';
import type { MediaItem, MediaKind, SourceKind } from '@/media/types';
import type { NativeEntry } from './native';

const some = <T>(value: T | null | undefined) => (value === null || value === undefined || value === '' ? undefined : value);
const positive = (value: number | null | undefined) => (value && value > 0 ? value : undefined);

/** Name for a file whose provider gives none: the end of its link. */
function nameFromUri(uri: string): string {
  let last = uri.split(/[?#]/)[0]!.split('/').pop() ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    // keep it as it is
  }
  return last.split('/').pop() || 'File';
}

/** null = "TVBeam can't open this type of file." */
export function toItem(source: SourceKind, e: NativeEntry, kind?: MediaKind): MediaItem | null {
  const fileName = some(e.name) ?? nameFromUri(e.uri);
  const mime = mimeOf(fileName, e.mime);
  const found = kind ?? kindOf(mime);
  if (!found) return null;
  const item: MediaItem = {
    key: `${source}:${e.id ?? e.uri}`,
    kind: found,
    source,
    uri: e.uri,
    name: (found === 'audio' && some(e.title)) || fileName,
    folder: some(e.folder),
    artist: some(e.artist),
    album: some(e.album),
    mime,
    sizeBytes: positive(e.sizeBytes),
    durationMs: found === 'photo' ? undefined : positive(e.durationMs),
    width: positive(e.width),
    height: positive(e.height),
    modifiedAt: positive(e.date),
    thumbUri: some(e.thumbUri) ?? (found === 'audio' ? undefined : e.uri),
    locked: e.locked || undefined,
  };
  // Stored as JSON in favorites, playlists and the queue: no empty fields.
  return Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined)) as unknown as MediaItem;
}
