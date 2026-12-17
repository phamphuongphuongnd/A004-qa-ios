/** "Open from Files": the system's picker. The file stays where it is; only the right to read it is kept. */
import { getDocumentAsync } from 'expo-document-picker';
import { withReader } from '@/media/reader';
import type { MediaItem } from '@/media/types';
import { isIos, nativeLibrary, type NativeEntry } from '../native';
import { toItem } from '../toItem';

export interface OpenedFiles {
  items: MediaItem[];
  /** Files TVBeam cannot open ("TVBeam can't open this type of file."). */
  refused: number;
  /**
   * Keys of items that will NOT open any more once the app was closed, because their provider does not allow it. Say so
   * before such an item goes into Favorites or a playlist.
   */
  onlyNow: string[];
}

const TYPES = ['image/*', 'video/*', 'audio/*'];

/** Empty `items` and 0 `refused` = the user pressed Back. */
export async function openFromFiles(): Promise<OpenedFiles> {
  if (isIos) return sort('files', await nativeLibrary().pickFiles(TYPES));
  const picked = await getDocumentAsync({ type: TYPES, multiple: true, copyToCacheDirectory: false });
  if (picked.canceled) return { items: [], refused: 0, onlyNow: [] };
  return sort('files', await nativeLibrary().describe(picked.assets.map((a) => a.uri)));
}

export function sort(source: 'files' | 'shared', entries: NativeEntry[]): OpenedFiles {
  const result: OpenedFiles = { items: [], refused: 0, onlyNow: [] };
  for (const e of entries) {
    const item = toItem(source, e);
    if (!item) {
      result.refused++;
      continue;
    }
    result.items.push(item);
    if (!e.kept) result.onlyNow.push(item.key);
  }
  return result;
}

/** Gives the right to read back to the system, when an item left every list. Android keeps at most 512 of them. */
export const forgetFile = (item: MediaItem) => nativeLibrary().release(item.uri);

/**
 * "Is it still there?" for a list, WITHOUT opening it: an iPhone photo in iCloud or a Google Drive file would be downloaded
 * by `itemStillOpens`. `unknown` = cannot be told this way (a network source, a library that is only partly shared): draw
 * the item like any other, the tap says it (E-08).
 */
export async function itemStillKnown(item: MediaItem): Promise<'yes' | 'gone' | 'unknown'> {
  try {
    return await nativeLibrary().exists(item.uri);
  } catch {
    return 'unknown';
  }
}

/** For "File not found" (E-08), every source: opens the file and closes it again. */
export async function itemStillOpens(item: MediaItem): Promise<'yes' | 'gone' | 'unreachable'> {
  try {
    await withReader(item.uri, async () => undefined);
    return 'yes';
  } catch (e) {
    return (e as { code?: string }).code === 'ERR_FILE_GONE' ? 'gone' : 'unreachable';
  }
}
