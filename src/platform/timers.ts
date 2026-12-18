/**
 * Timers for casting that keep going while the app is in the background on Android.
 *
 * React Native runs JS timers in `JavaTimerManager.doFrame`, on the Choreographer, i.e. on the screen's VSYNC. The
 * headless task of `CastingService` lets them run in the background, but they still wait for a frame: with the screen
 * off there is none, and an Android 14 Samsung (A13) gives none to an app without a visible window either. A slideshow
 * then stood on one photo, and a DLNA TV was never asked again (18/12). Native events reach JS through its message
 * queue, not the Choreographer: so on Android these timers are a `Handler` of modules/tvbeam-playback that sends
 * `onTimer`. iPhone, tests and a build without that function: the JS timers.
 *
 * Same names as the globals: `import { clearTimeout, setTimeout } from '@/platform/timers'` changes nothing else.
 */

/** modules/tvbeam-playback, Android: one `Handler.postDelayed` per id. */
export interface NativeTimers {
  setTimer(id: number, ms: number): void;
  /** Nothing happens for an id that already fired or was cleared. */
  clearTimer(id: number): void;
  addListener(event: 'onTimer', listener: (e: { id: number }) => void): { remove(): void };
}

export class TimerHandle {
  constructor(private readonly cancel: () => void) {}
  /** Any number of times. */
  clear(): void {
    this.cancel();
  }
}

let native: NativeTimers | null = null;
let listening: { remove(): void } | null = null;
const waiting = new Map<number, () => void>();
let nextId = 1;

/** At start-up on Android, with the module, if this build has the timers; `null` = back to the JS timers (tests). */
export function setNativeTimers(timers: NativeTimers | null): void {
  listening?.remove();
  listening = null;
  for (const id of waiting.keys()) native?.clearTimer(id);
  waiting.clear();
  native = timers && typeof timers.setTimer === 'function' ? timers : null;
  listening = native?.addListener('onTimer', ({ id }) => fire(id)) ?? null;
}

function fire(id: number): void {
  const fn = waiting.get(id);
  if (!fn) return; // cleared meanwhile, or of a JS that was reloaded
  waiting.delete(id);
  fn();
}

export function setTimeout(fn: () => void, ms = 0): TimerHandle {
  const timers = native;
  if (!timers) {
    const h = globalThis.setTimeout(fn, ms);
    return new TimerHandle(() => globalThis.clearTimeout(h));
  }
  const id = nextId++;
  waiting.set(id, fn);
  timers.setTimer(id, Math.max(0, ms || 0));
  return new TimerHandle(() => {
    if (waiting.delete(id)) timers.clearTimer(id);
  });
}

export function clearTimeout(handle: TimerHandle | null | undefined): void {
  handle?.clear();
}

/** Each run after the one before has ended, `ms` apart. */
export function setInterval(fn: () => void, ms: number): TimerHandle {
  if (!native) {
    const h = globalThis.setInterval(fn, ms);
    return new TimerHandle(() => globalThis.clearInterval(h));
  }
  let current: TimerHandle | null = null;
  let stopped = false;
  const again = () => {
    current = setTimeout(() => {
      if (stopped) return;
      again();
      fn();
    }, ms);
  };
  again();
  return new TimerHandle(() => {
    stopped = true;
    current?.clear();
  });
}

export const clearInterval = clearTimeout;
