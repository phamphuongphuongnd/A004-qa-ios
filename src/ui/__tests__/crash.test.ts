/** Q3c-01: a write that found the phone full is no "Something went wrong — … are saved". */
import { isStorageFull } from '@/platform/storageFull';

import { clearCrash, installCrashHandler, useCrashed } from '../crash';
import { hideToast, toasts } from '../toasts';

jest.mock('react', () => ({ ...jest.requireActual('react'), useSyncExternalStore: (_s: unknown, get: () => unknown) => get() }));

const handler = () => {
  let set: (e: unknown, fatal?: boolean) => void = () => undefined;
  const original = jest.fn();
  installCrashHandler({ getGlobalHandler: () => original, setGlobalHandler: (h) => void (set = h) }, false);
  return { throw: (e: unknown) => set(e, true), original };
};

it('storage full from SQLite or Android, also wrapped by Drizzle', () => {
  const drizzle = Object.assign(new Error('Failed to run the query'), { name: 'DrizzleError', cause: new Error('Call to function NativeStatement.finalizeAsync has been rejected. → Caused by: Error code 13: database or disk is full') });
  expect([isStorageFull(drizzle), isStorageFull(new Error('write failed: ENOSPC (No space left on device)')), isStorageFull({ code: 'SQLITE_FULL' })]).toEqual([true, true, true]);
  expect([isStorageFull(new Error('UNIQUE constraint failed')), isStorageFull(null), isStorageFull('timeout')]).toEqual([false, false, false]);
});

it('the phone is full: a toast that nothing was saved, the page stays; anything else: the calm screen', () => {
  const h = handler();
  h.throw(Object.assign(new Error('Failed to run the query'), { cause: new Error('database or disk is full') }));
  expect(useCrashed()).toBe(false);
  expect(toasts.get()?.message).toBe('Your phone is out of storage. Free up some space and try again. Nothing was saved.');
  hideToast();
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  h.throw(new TypeError('x is undefined'));
  expect(useCrashed()).toBe(true);
  expect(h.original).not.toHaveBeenCalled();
  quiet.mockRestore();
  clearCrash();
});
