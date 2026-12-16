/** A photo as the TV should get it (product.md §3.3, §3.4). The user's file is only read; copies live in the cache. */
import { Directory, File, Paths } from 'expo-file-system';
import { readJpeg } from './jpeg';
import { mimeOf } from './mime';
import { SCREEN, sendAsIs, type PhotoQuality, type Turn } from './photoPlan';
import { nativeFiles, withReader } from './reader';
import type { MediaItem } from './types';

export interface TvPhoto {
  /** The original, or a JPEG in the cache. */
  uri: string;
  mime: 'image/jpeg';
  fileName: string;
  width: number;
  height: number;
  /** Deletes the copy, if there is one. Never the original. */
  discard(): void;
}

const FOLDER = 'tv-photos';
let cleaned = false;
let copies = 0;
/** One at a time: two 4K pictures in memory at once are too much for small phones. */
let turnstile: Promise<unknown> = Promise.resolve();

/** Rejects with `ERR_FILE_GONE` / `ERR_FILE_READ` like withReader. */
export function photoForTv(item: MediaItem, quality: PhotoQuality, turn: Turn = 0, signal?: AbortSignal): Promise<TvPhoto> {
  const work = turnstile.then(() => {
    signal?.throwIfAborted();
    return make(item, quality, turn);
  });
  turnstile = work.catch(() => undefined);
  return work;
}

async function make(item: MediaItem, quality: PhotoQuality, turn: Turn): Promise<TvPhoto> {
  if (!cleaned) {
    cleaned = true;
    const folder = new Directory(Paths.cache, FOLDER);
    if (folder.exists) folder.delete(); // copies of an earlier run
  }
  if (mimeOf(item.name, item.mime) === 'image/jpeg' && turn === 0) {
    const jpeg = await withReader(item.uri, readJpeg);
    if (jpeg && sendAsIs(jpeg, quality, turn)) {
      return { uri: item.uri, mime: 'image/jpeg', fileName: item.name, width: jpeg.width, height: jpeg.height, discard: () => undefined };
    }
  }
  const { width, height } = SCREEN[quality];
  const name = `photo-${++copies}`;
  const photo = await nativeFiles().renderPhoto(item.uri, name, width, height, turn);
  const discard = () => {
    const file = new File(Paths.cache, FOLDER, `${name}.jpg`);
    if (file.exists) file.delete();
  };
  return { ...photo, mime: 'image/jpeg', fileName: `${item.name.replace(/\.[^.]+$/, '')}.jpg`, discard };
}
