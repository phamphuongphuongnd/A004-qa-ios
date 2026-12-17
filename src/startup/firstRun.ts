import { usePathname, useRootNavigationState } from 'expo-router';
import { useEffect, useRef } from 'react';

import { db, getSetting } from '@/db';
import { router } from '@/services/router';

/**
 * S-01 opens once, on the very first start, in front of the library (product.md §4.3). Not when the app was opened by a
 * link or a share: that person came for something else, and the library asks for access by itself (S-02).
 */
export const needsOnboarding = (onboarded: boolean, pathname: string): boolean => !onboarded && pathname === '/';

/** Once, at the root. In place of the library, not over it: Back on page 1 leaves the app. S-01 sets `onboarded` itself (`useOnboarding`). */
export function useFirstRun(): void {
  const ready = !!useRootNavigationState()?.key;
  const pathname = usePathname();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    if (needsOnboarding(getSetting(db, 'onboarded'), pathname)) router.replace('/onboarding');
  }, [ready, pathname]);
}
