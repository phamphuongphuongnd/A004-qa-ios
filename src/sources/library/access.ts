/** Permission to see the phone's photos, videos and music (product.md §6). Explain first, then ask. */
import { getPermissionsAsync, presentPermissionsPicker, requestPermissionsAsync } from 'expo-media-library';
import type { MediaKind } from '@/media/types';
import { isIos, nativeLibrary } from '../native';

/** `some` = only the photos the user picked: "You shared 12 photos" + "Manage". `blocked` = only "Open settings" helps. */
export type LibraryAccess = 'all' | 'some' | 'ask' | 'blocked';

type Answer = Awaited<ReturnType<typeof getPermissionsAsync>>;
const read = (p: Answer): LibraryAccess =>
  p.granted || p.accessPrivileges === 'limited' ? (p.accessPrivileges === 'limited' ? 'some' : 'all') : p.canAskAgain ? 'ask' : 'blocked';

/** Photos and videos are one question to the user, music is another. */
const asked = (kind: MediaKind) => (kind === 'audio' ? (['audio'] as const) : (['photo', 'video'] as const));

export async function libraryAccess(kind: MediaKind): Promise<LibraryAccess> {
  if (isIos && kind === 'audio') return nativeLibrary().musicAccess(false);
  return read(await getPermissionsAsync(false, [...asked(kind)]));
}

export async function askLibraryAccess(kind: MediaKind): Promise<LibraryAccess> {
  const answer = isIos && kind === 'audio' ? await nativeLibrary().musicAccess(true) : read(await requestPermissionsAsync(false, [...asked(kind)]));
  nativeLibrary().refresh();
  return answer;
}

/** "Manage": the system's own picker for partial access. */
export async function changeSelection(): Promise<void> {
  await presentPermissionsPicker();
  nativeLibrary().refresh();
}
