/** S-01: three pages, then the library. Back goes one page back; "Skip" goes to the page that asks for access. */
import { useState } from 'react';

import { db, setSettings } from '@/db';
import { router } from '@/services/router';
import { askLibraryAccess } from '@/sources/library';
import { useBackStep } from '@/ui/backHandler';
import { useIsFocused } from 'expo-router';

export const PAGES = 3;

export function useOnboarding() {
  const [page, setPage] = useState(0);
  const [asking, setAsking] = useState(false);
  const focused = useIsFocused();
  useBackStep(focused && page > 0, () => {
    setPage(page - 1);
    return true;
  });
  const finish = () => {
    setSettings(db, { onboarded: true });
    router.replace('/');
  };
  return {
    page,
    /** Also from a swipe. */
    goTo: (n: number) => setPage(Math.max(0, Math.min(PAGES - 1, n))),
    next: () => setPage(Math.min(PAGES - 1, page + 1)),
    skip: () => setPage(PAGES - 1),
    asking,
    /** Whatever the answer is, the library says what is missing (S-02). */
    allow: async () => {
      if (asking) return;
      setAsking(true);
      try {
        await askLibraryAccess('photo');
      } finally {
        finish();
      }
    },
    notNow: finish,
  };
}
