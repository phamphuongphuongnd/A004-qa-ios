/** S-06: what is found, what is bold, what was searched for lately. */
import type { MediaItem } from '@/media/types';
import { libraryGroups, libraryPage, type LibraryGroup } from '@/sources/library';

/** Of each group; more behind "See all". */
export const SHOWN = 6;
export const RECENT_MAX = 5;

export type FoundAlbum = LibraryGroup & { kind: 'photo' | 'video' };
export interface Found {
  videos: { items: MediaItem[]; total: number };
  music: { items: MediaItem[]; total: number };
  albums: { items: FoundAlbum[]; total: number };
  photos: { items: MediaItem[]; total: number };
}

/** A kind without permission is simply empty. */
export async function searchLibrary(query: string): Promise<Found> {
  const items = async (kind: 'video' | 'audio' | 'photo') => {
    const page = await libraryPage({ kind, search: query }, 0, SHOWN);
    return { items: page.items, total: page.total };
  };
  const [videos, music, photos, photoAlbums, videoFolders] = await Promise.all([
    items('video'), items('audio'), items('photo'), libraryGroups('photo', 'folder', query), libraryGroups('video', 'folder', query),
  ]);
  const albums = bothKinds(photoAlbums, videoFolders);
  return { videos, music, albums: { items: albums.slice(0, SHOWN), total: albums.length }, photos };
}
/** A folder with photos and videos comes once, as photos. */
export function bothKinds(photoAlbums: readonly LibraryGroup[], videoFolders: readonly LibraryGroup[]): FoundAlbum[] {
  const have = new Set(photoAlbums.map((a) => a.id));
  return [...photoAlbums.map((a) => ({ ...a, kind: 'photo' as const })), ...videoFolders.filter((f) => !have.has(f.id)).map((f) => ({ ...f, kind: 'video' as const }))];
}
export const nothingFound = (f: Found) => !f.videos.total && !f.music.total && !f.albums.total && !f.photos.total;

/** One letter at a time, like `foldForSearch` of LibraryIndex.kt: what is bold must be what was matched. */
function fold(text: string): { folded: string; at: number[] } {
  let folded = '';
  const at: number[] = [];
  let i = 0;
  for (const letter of text) {
    const plain = letter.normalize('NFD').replace(/\p{Mn}+/gu, '').toLowerCase().replace(/đ/g, 'd');
    for (let n = 0; n < plain.length; n++) at.push(i);
    folded += plain;
    i += letter.length;
  }
  at.push(text.length);
  return { folded, at };
}

/** "Beach day.mp4", "beach" → [{ Beach, hit }, {  day.mp4 }]. */
export function boldParts(text: string, query: string): { text: string; hit: boolean }[] {
  const { folded, at } = fold(text);
  const hits = new Array<boolean>(text.length).fill(false);
  for (const word of fold(query).folded.split(/\s+/).filter(Boolean)) {
    // Up to the start of the next letter: an accent written as its own sign stays with its letter.
    for (let from = folded.indexOf(word); from >= 0; from = folded.indexOf(word, from + word.length)) hits.fill(true, at[from], at[from + word.length]);
  }
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts.at(-1);
    if (last && last.hit === hits[i]) last.text += text[i];
    else parts.push({ text: text[i]!, hit: hits[i]! });
  }
  return parts;
}
/** The newest first, no repeats, at most 5. */
export function withSearch(recent: readonly string[], query: string): readonly string[] {
  const clean = query.trim();
  if (!clean) return recent;
  return [clean, ...recent.filter((r) => r.toLowerCase() !== clean.toLowerCase())].slice(0, RECENT_MAX);
}
