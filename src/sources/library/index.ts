/**
 * The phone's library in pages. All entries stay on the native side (LibraryIndex.kt), so 5,000 photos cost JS only what
 * is on screen. Nothing here asks for permission (access.ts); without it every list is empty.
 */
import type { MediaItem, MediaKind } from '@/media/types';
import { nativeLibrary, type LibraryQuery } from '../native';
import { toItem } from '../toItem';

export { askLibraryAccess, changeSelection, libraryAccess, type LibraryAccess } from './access';

export type LibrarySort = LibraryQuery['sort'];
export type LibraryGrouping = NonNullable<LibraryQuery['by']>;

export interface LibraryList {
  kind: MediaKind;
  /** Default: newest first; music by name. */
  sort?: LibrarySort;
  /** One folder (or album), artist or music album: `{ by, id }` of a LibraryGroup. */
  group?: { by: LibraryGrouping; id: string };
  /** By name, accents and word order ignored; for music also artist and album. */
  search?: string;
}

/** A photo album / folder, an artist or a music album. */
export interface LibraryGroup {
  by: LibraryGrouping;
  id: string;
  /** Empty = unknown artist or album: the screen has the words. */
  name: string;
  /** Artist of a music album. */
  detail?: string;
  count: number;
  /** Date of its newest file. */
  newest: number;
  coverUri?: string;
}

export interface LibraryPage {
  items: MediaItem[];
  total: number;
  /** Of the whole list ("214 songs · 13 h 20 min"), with the first page only. Photos: undefined. */
  durationMs?: number;
  /** undefined = that was the last page. */
  nextOffset?: number;
}

export const PAGE = 60;
/** product.md §3.2. */
export const MAX_QUEUE = 5000;

export async function libraryPage(list: LibraryList, offset = 0, limit = PAGE): Promise<LibraryPage> {
  const { total, durationMs, items } = await nativeLibrary().list({
    kind: list.kind,
    sort: list.sort ?? (list.kind === 'audio' ? 'name' : 'newest'),
    by: list.group?.by,
    group: list.group?.id,
    search: list.search?.trim() || undefined,
    offset,
    limit,
  });
  const next = offset + items.length;
  return {
    total,
    durationMs: durationMs || undefined,
    items: items.flatMap((e) => toItem('library', e, list.kind) ?? []),
    nextOffset: items.length && next < total ? next : undefined,
  };
}

export async function libraryGroups(kind: MediaKind, by: LibraryGrouping, search?: string): Promise<LibraryGroup[]> {
  const groups = await nativeLibrary().groups(kind, by, search?.trim() || undefined);
  return groups.map((g) => ({ by, id: g.id, name: g.name, detail: g.detail ?? undefined, count: g.count, newest: g.newest, coverUri: g.coverUri ?? undefined }));
}

/** "Cast all": the whole list, at most 5,000 items ("Only the first 5,000 items were added." when `total` is more). */
export async function everythingIn(list: LibraryList): Promise<{ items: MediaItem[]; total: number }> {
  const items: MediaItem[] = [];
  let total = 0;
  for (let offset: number | undefined = 0; offset !== undefined && offset < MAX_QUEUE; ) {
    const page: LibraryPage = await libraryPage(list, offset, Math.min(500, MAX_QUEUE - offset));
    items.push(...page.items.filter((i) => !i.locked));
    total = page.total;
    offset = page.nextOffset;
  }
  return { items, total };
}
