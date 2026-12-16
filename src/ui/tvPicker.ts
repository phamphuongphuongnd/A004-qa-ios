/**
 * S-10 "Cast to" is a sheet over any screen, not a route. Everything that needs a TV calls `openTvPicker()`: the TV
 * button, Play when nothing is connected, "Cast" that answered `needsTv`. The S-10 lane draws its sheet once at the root
 * (app/_layout.tsx), open while `useTvPickerOpen()`.
 */
import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
function set(next: boolean) {
  if (open === next) return;
  open = next;
  listeners.forEach((l) => l());
}

export const openTvPicker = () => set(true);
export const closeTvPicker = () => set(false);
export const useTvPickerOpen = () => useSyncExternalStore(subscribe, () => open);
