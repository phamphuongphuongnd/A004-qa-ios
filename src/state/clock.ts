import type { Clock } from './ports';
import { clearTimeout, setTimeout, type TimerHandle } from '@/platform/timers';

/** A date that runs ahead of the monotonic clock by more than this: the phone slept. Below it, an ordinary correction. */
const SLEPT_MS = 5000;

/**
 * `performance.now()` can stand still while an Android phone is in deep sleep, so a sleep timer would end late. Time the
 * date shows but the monotonic clock missed is added. A date set BACK is ignored; one set forward by hand during a
 * session cannot be told from sleep and counts as time passed.
 */
export function createClock(date: () => number, steady: () => number): Pick<Clock, 'now' | 'mono'> {
  let slept = 0;
  let lastDate = date();
  let lastSteady = steady();
  return {
    now: date,
    mono() {
      const d = date();
      const s = steady();
      const missed = d - lastDate - (s - lastSteady);
      if (missed > SLEPT_MS) slept += missed;
      lastDate = d;
      lastSteady = s;
      return s + slept;
    },
  };
}

/** See the note on background timers in ports.ts. */
export const systemClock: Clock = {
  ...createClock(
    () => Date.now(),
    () => performance.now(),
  ),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as TimerHandle),
};
