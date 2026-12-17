/** What S-02 and S-06 remember between two starts (src/db settings). */
import { db, getSetting, setSettings, type AppSettings } from '@/db';

export type LibrarySource = AppSettings['librarySource'];

export const remembered = {
  source: (): LibrarySource => getSetting(db, 'librarySource'),
  setSource: (librarySource: LibrarySource) => setSettings(db, { librarySource }),
  searches: (): readonly string[] => getSetting(db, 'recentSearches'),
  setSearches: (s: readonly string[]) => setSettings(db, { recentSearches: [...s] }),
};
