/**
 * What was tapped, handed to a screen that is a route: S-19 "View on phone" and S-15 "Slideshow". A route takes only
 * text, and up to 5,000 items do not fit into an address. Every screen with items uses it: library, network, Saved.
 */
import { useSyncExternalStore } from 'react';

import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';

export interface Viewing {
  /** The list that was on screen: swiping goes through it, "Cast" makes it the queue. */
  items: readonly MediaItem[];
  index: number;
}

function slot<T>(empty: T) {
  let value = empty;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}
const viewing = slot<Viewing | null>(null);
const forSlideshow = slot<readonly MediaItem[]>([]);

/** Opens S-19. */
export function viewOnPhone(items: readonly MediaItem[], index = 0): void {
  if (!items[index]) return;
  viewing.set({ items, index });
  router.push('/preview');
}
/** Opens S-15. */
export function prepareSlideshow(items: readonly MediaItem[]): void {
  if (!items.length) return;
  forSlideshow.set(items);
  router.push('/slideshow');
}

export const viewingNow = viewing.get;
export const showInViewer = (index: number) => {
  const v = viewing.get();
  if (v?.items[index] && v.index !== index) viewing.set({ ...v, index });
};
/** The rest of the list was read. Nothing happens when something else is shown by now, or the list was replaced. */
export function extendViewing(shown: Viewing | null, items: readonly MediaItem[]): void {
  const v = viewing.get();
  if (!v || v.items !== shown?.items || items.length <= v.items.length || items[v.index]?.key !== v.items[v.index]?.key) return;
  viewing.set({ items, index: v.index });
}
export const useViewing = () => useSyncExternalStore(viewing.subscribe, viewing.get);
/** S-15: the photos to show. Empty after the app was restarted by the system: go back. */
export const useSlideshowItems = () => useSyncExternalStore(forSlideshow.subscribe, forSlideshow.get);
