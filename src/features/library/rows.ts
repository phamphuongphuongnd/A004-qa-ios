/** Months between the pictures (S-02 "December 2026"), as rows for a list with sticky headers. */
import type { MediaItem } from '@/media/types';
import type { LibrarySort } from '@/sources/library';
import { formatMonth } from '@/ui/format';

export type GridRow = { type: 'month'; key: string; title: string } | { type: 'item'; key: string; item: MediaItem; /** In the list without months. */ index: number; /** In its month: column = `place % columns`. */ place: number };
export interface GridRows {
  rows: GridRow[];
  /** For `stickyHeaderIndices`. */
  months: number[];
}

const monthOf = (ms: number) => {
  const d = new Date(ms);
  return d.getFullYear() * 12 + d.getMonth();
};

/** Only a list by date has months; `null` = none wanted. An item without a date stays under the month before it. */
export function gridRows(items: readonly MediaItem[], sort: LibrarySort | null): GridRows {
  const rows: GridRow[] = [];
  const months: number[] = [];
  const dated = sort === 'newest' || sort === 'oldest';
  let month = NaN;
  let place = 0;
  items.forEach((item, index) => {
    const its = dated && item.modifiedAt ? monthOf(item.modifiedAt) : month;
    if (its !== month && !Number.isNaN(its)) {
      month = its;
      place = 0;
      months.push(rows.length);
      // Intl is slow on phones: once a month, not once a photo.
      rows.push({ type: 'month', key: `month:${month}`, title: formatMonth(item.modifiedAt!) });
    }
    rows.push({ type: 'item', key: item.key, item, index, place: place++ });
  });
  return { rows, months };
}
