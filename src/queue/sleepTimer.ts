/** Sleep timer (§3.9, S-14). `now` is a clock that only goes forward (Clock.mono in src/state). */
export const SLEEP_MINUTES = [15, 30, 45, 60, 90] as const;
export type SleepMinutes = (typeof SLEEP_MINUTES)[number];
export const SLEEP_WARNING_MS = 60_000;
const ADD_MS = 15 * 60_000;

export type SleepTimer =
  | { readonly mode: 'minutes'; readonly endsAt: number }
  /** `quiet`: less than a minute was left when it was set, so "Stopping in 1 minute" would be wrong. */
  | { readonly mode: 'endOfItem'; readonly quiet: boolean };

export const sleepIn = (minutes: number, now: number): SleepTimer => ({ mode: 'minutes', endsAt: now + minutes * 60_000 });
export const sleepAtEnd = (itemLeftMs: number | null): SleepTimer => ({ mode: 'endOfItem', quiet: itemLeftMs !== null && itemLeftMs <= SLEEP_WARNING_MS });

/** Time left; null = not known yet ("End of current item" and the TV gave no length). */
export function sleepLeftMs(t: SleepTimer, now: number, itemLeftMs: number | null): number | null {
  return t.mode === 'minutes' ? Math.max(0, t.endsAt - now) : itemLeftMs;
}

/** The "Stopping in 1 minute" notice. */
export function sleepWarning(t: SleepTimer, now: number, itemLeftMs: number | null): boolean {
  if (t.mode === 'endOfItem' && t.quiet) return false;
  const left = sleepLeftMs(t, now, itemLeftMs);
  return left !== null && left <= SLEEP_WARNING_MS;
}

/** Only for the minutes mode: "End of current item" is over when the item is. */
export const sleepExpired = (t: SleepTimer, now: number) => t.mode === 'minutes' && now >= t.endsAt;

/** "Add 15 min": from what is left; "End of current item" becomes a plain timer. */
export const addSleep = (t: SleepTimer, now: number, itemLeftMs: number | null): SleepTimer => ({
  mode: 'minutes',
  endsAt: now + (sleepLeftMs(t, now, itemLeftMs) ?? 0) + ADD_MS,
});
