/** What S-02 and S-06 remember. In memory until src/db has the two settings (`librarySource`, `recentSearches`; asked L3 16/12). */
export type LibrarySource = 'photos' | 'videos' | 'music' | 'network';

let source: LibrarySource = 'photos';
let searches: readonly string[] = [];

export const remembered = {
  source: () => source,
  setSource: (s: LibrarySource) => void (source = s),
  searches: () => searches,
  setSearches: (s: readonly string[]) => void (searches = s),
};
