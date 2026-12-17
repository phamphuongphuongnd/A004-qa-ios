/** Choosing several items on a screen with one ListLoader. The system's Back leaves the mode first. */
import { useIsFocused } from 'expo-router';
import { useState } from 'react';

import type { MediaItem } from '@/media/types';
import { useBackStep } from '@/ui/backHandler';

import type { ListLoader } from './listLoader';
import { chooseAll, chosenCount, chosenItems, isChosen, toggle, type MaybeSelection } from './selection';

export function useSelection(loader: ListLoader, total: number) {
  const [held, setHeld] = useState<{ loader: ListLoader; chosen: MaybeSelection }>({ loader, chosen: null });
  // Another chip, album or sort order: what was chosen there is not on screen any more.
  const chosen = held.loader === loader ? held.chosen : null;
  const set = (next: MaybeSelection) => setHeld({ loader, chosen: next });
  const count = chosen ? chosenCount(chosen, total) : 0;
  useBackStep(useIsFocused() && !!chosen, () => {
    set(null);
    return true;
  });
  return {
    /** Another object whenever something is chosen: for `extraData`. */
    state: chosen,
    /** Draw the circles, "3 selected" and the actions. */
    active: !!chosen,
    count,
    everything: !!chosen && count === total,
    has: (key: string) => !!chosen && isChosen(chosen, key),
    /** Long press, and a tap while `active`. */
    toggle: (item: MediaItem) => setHeld((h) => ({ loader, chosen: toggle(h.loader === loader ? h.chosen : null, item, total) })),
    selectAll: () => set(chooseAll()),
    clear: () => set(null),
    /** The chosen items; stays in the mode ("Add to playlist" asks which one first). */
    peek: async (then: (items: MediaItem[], total: number) => void) => {
      if (chosen) then(chosenItems(chosen, (chosen.all ? await loader.all() : loader.get()).items), count);
    },
    /** The chosen items, then leaves the mode: `finish((items, total) => castMany(items, total))`. */
    finish: async (then: (items: MediaItem[], total: number) => void) => {
      if (!chosen) return;
      then(chosenItems(chosen, (chosen.all ? await loader.all() : loader.get()).items), count);
      set(null);
    },
  };
}
