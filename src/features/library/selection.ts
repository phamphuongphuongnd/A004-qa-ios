/**
 * Choosing several items (S-02, S-03, S-04): what is chosen, how many, and the items themselves in the order of the list.
 * "Select all" means the whole list, also what is not read yet; it is instant because it remembers only the exceptions.
 */
import type { MediaItem } from '@/media/types';

export interface Selection {
  /** Every item is chosen except `keys`; otherwise only `keys` are. */
  readonly all: boolean;
  readonly keys: ReadonlyMap<string, MediaItem>;
}
/** null = not choosing. */
export type MaybeSelection = Selection | null;

export const isChosen = (s: Selection, key: string) => s.keys.has(key) !== s.all;
export const chosenCount = (s: Selection, total: number) => (s.all ? Math.max(0, total - s.keys.size) : s.keys.size);

/** The long press that starts it, and every tap after that. The last one taken away ends it. */
export function toggle(s: MaybeSelection, item: MediaItem, total: number): MaybeSelection {
  if (!s) return { all: false, keys: new Map([[item.key, item]]) };
  const keys = new Map(s.keys);
  if (!keys.delete(item.key)) keys.set(item.key, item);
  const next = { all: s.all, keys };
  return chosenCount(next, total) ? next : null;
}
export const chooseAll = (): Selection => ({ all: true, keys: new Map() });

/** `items`: the list as far as it is read; for `all` the whole list. */
export function chosenItems(s: Selection, items: readonly MediaItem[]): MediaItem[] {
  const found = items.filter((i) => isChosen(s, i.key));
  if (s.all || found.length === s.keys.size) return found;
  // Chosen, then pushed out of the list by a refresh: still what the person chose.
  const have = new Set(found.map((i) => i.key));
  return [...found, ...[...s.keys.values()].filter((i) => !have.has(i.key))];
}
