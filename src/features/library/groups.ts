/** Albums and folders in the order chosen in S-02, and their names. */
import { t } from '@/i18n';
import type { LibraryGroup, LibrarySort } from '@/sources/library';

/** "Largest" = the most files. A group without a name comes last by name. */
export function sortGroups(groups: readonly LibraryGroup[], sort: LibrarySort): readonly LibraryGroup[] {
  const list = [...groups];
  switch (sort) {
    case 'newest':
      return list.sort((a, b) => b.newest - a.newest);
    case 'oldest':
      return list.sort((a, b) => a.newest - b.newest);
    case 'largest':
      return list.sort((a, b) => b.count - a.count);
    case 'name':
      return list.sort((a, b) => Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }
}

/** Files outside every folder: "Phone storage"; music without tags: "Unknown artist" / "Unknown album". */
export const groupName = (g: Pick<LibraryGroup, 'by' | 'name'>): string => g.name || t(`unknown.${g.by}`);
