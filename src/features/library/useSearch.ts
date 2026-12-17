import { useEffect, useState } from 'react';

import { remembered } from './remembered';
import { searchLibrary, withSearch, type Found } from './search';

/** After the last letter typed. */
export const WAIT_MS = 200;

export function useSearch() {
  const [query, setQuery] = useState('');
  const [got, setGot] = useState<{ query: string; found: Found | null } | null>(null);
  const [recent, setRecent] = useState(remembered.searches);
  const asked = query.trim();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    const timer = setTimeout(() => {
      searchLibrary(asked).then(
        (found) => live && setGot({ query: asked, found }),
        () => live && setGot({ query: asked, found: null }),
      );
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asked, attempt]);
  const save = (next: readonly string[]) => {
    remembered.setSearches(next);
    setRecent(next);
  };
  return {
    query,
    setQuery,
    /** Empty field: "Recent searches". While typing on, the results of the word before stay. */
    status: !asked ? ('idle' as const) : !got ? ('searching' as const) : got.found ? ('found' as const) : ('failed' as const),
    /** What `found` belongs to; for the bold letters. */
    shown: asked && got ? got.query : '',
    found: asked ? (got?.found ?? null) : null,
    /** "Try again" after `failed`. */
    retry: () => setAttempt(attempt + 1),
    recent,
    /** Search key of the keyboard, or a result was opened: worth remembering. Half-typed words are not. */
    keep: () => save(withSearch(recent, query)),
    remove: (entry: string) => save(recent.filter((r) => r !== entry)),
    clearRecent: () => save([]),
  };
}
