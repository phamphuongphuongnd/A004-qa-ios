/** S-05: files another app handed over. */
import { useSyncExternalStore } from 'react';

import { router } from '@/services/router';
import type { OpenedFiles } from '@/sources/files';
import { onShare } from '@/sources/share';

let current: OpenedFiles | null = null;
const listeners = new Set<() => void>();
const set = (files: OpenedFiles | null) => {
  current = files;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Once, at the root of the app, when the first screen can be drawn. A share that comes while the sheet is open replaces it. */
export const listenForShares = (): (() => void) =>
  onShare((files) => {
    const open = current !== null;
    set(files);
    if (!open) router.push('/share');
  });

/** null = the sheet was opened without a share, or is closing: go back. */
export const useShared = () => useSyncExternalStore(subscribe, () => current);
/** The sheet closed. */
export const doneWithShared = () => set(null);
