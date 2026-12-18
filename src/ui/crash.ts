/**
 * The last net (pattern: A001 `src/ui/Crash.tsx`): after an error nobody caught in a handler or a timer, the root shows one
 * calm screen instead of the app closing. What the person saved is in the database already.
 */
import { useSyncExternalStore } from 'react';

import { isStorageFull } from '@/platform/storageFull';
import { t } from '@/i18n';

import { showToast } from './toasts';

let crashed = false;
const listeners = new Set<() => void>();
const set = (next: boolean) => {
  crashed = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useCrashed = () => useSyncExternalStore(subscribe, () => crashed);
/** "Try again": the app is drawn anew. */
export const clearCrash = () => set(false);

interface ErrorUtils {
  getGlobalHandler(): (error: unknown, isFatal?: boolean) => void;
  setGlobalHandler(handler: (error: unknown, isFatal?: boolean) => void): void;
}

/** Development keeps the red box. */
export function installCrashHandler(utils = (globalThis as { ErrorUtils?: ErrorUtils }).ErrorUtils, dev = __DEV__): void {
  if (!utils) return;
  const original = utils.getGlobalHandler();
  utils.setGlobalHandler((error, isFatal) => {
    // A write that found the phone full (Q3c-01): nothing was saved, and the page it came from stays as it was, so the
    // person can free some space and press the same button again. Not "Something went wrong", which says all is saved.
    if (isFatal && isStorageFull(error)) return showToast(t('storageFull'));
    if (dev || !isFatal) return original(error, isFatal);
    // Only the kind of error: its text can hold file names.
    console.error(`TVBeam: unexpected ${error instanceof Error ? error.name : 'error'}`);
    set(true);
  });
}
