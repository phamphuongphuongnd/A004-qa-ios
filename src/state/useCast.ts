/** React side of the controller: the only file of src/state that knows React. */
import { useEffect, useReducer, useSyncExternalStore } from 'react';

import { CastController } from './castController';
import type { CastSnapshot } from './castTypes';
import type { CastDeps, MusicState } from './ports';

let controller: CastController | null = null;
let music: CastDeps['music'] | null = null;

/** Once, at start-up, after the database is migrated. `restore()` can wait until the first screen is drawn. */
export function initCast(deps: CastDeps): CastController {
  controller ??= new CastController(deps);
  music ??= deps.music;
  return controller;
}
/** The controller, for event handlers: `cast().togglePlay()`. */
export function cast(): CastController {
  if (!controller) throw new Error('initCast has not run');
  return controller;
}

/**
 * Re-renders only when the picked value changes: `useCast((s) => s.status)`. Pick a value that is IN the snapshot (or a
 * string / number / boolean made from it); building an object or an array in `pick` would re-render for ever.
 */
export function useCast<T>(pick: (s: CastSnapshot) => T): T {
  'use no memo';
  const c = cast();
  return useSyncExternalStore(c.subscribe, () => pick(c.getSnapshot()));
}

/** Position for the seek bar: moves on between the TV's reports. Use it in the bar only, not in the whole screen. */
export function usePosition(everyMs = 500): { positionMs: number; durationMs: number | undefined } {
  'use no memo';
  const c = cast();
  const p = useSyncExternalStore(c.subscribeProgress, c.getProgress);
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!p.running) return;
    const h = setInterval(again, everyMs);
    return () => clearInterval(h);
  }, [p.running, everyMs]);
  return { positionMs: c.positionNow(), durationMs: p.durationMs };
}

/** S-16: how far the photo on the TV is, 0…1. Stands still while paused. null = nothing to show. Use it in the bar only. */
export function usePhotoProgress(): number | null {
  'use no memo';
  const c = cast();
  useCast((s) => `${s.status}${s.queue.index}`);
  const now = c.photoNow();
  const [, again] = useReducer((n: number) => n + 1, 0);
  const running = !!now?.running;
  useEffect(() => {
    if (!running) return;
    const h = setInterval(again, 250);
    return () => clearInterval(h);
  }, [running]);
  return now ? now.part : null;
}

/** "Next item in 3 s" after an item that did not play: 3, 2, 1, or null. Use it in that line only. */
export function useNextItemIn(): number | null {
  'use no memo';
  const c = cast();
  const at = useCast((s) => s.problem?.nextAtMono ?? null);
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (at === null) return;
    const h = setInterval(again, 250);
    return () => clearInterval(h);
  }, [at]);
  const left = at === null ? null : c.nextItemInMs();
  return left === null ? null : Math.ceil(left / 1000);
}

/** "Music" of S-16: title, playing, volume of the phone's player. */
export function useMusic(): MusicState {
  const m = music;
  if (!m) throw new Error('initCast has not run');
  return useSyncExternalStore(m.subscribe, m.getState);
}
