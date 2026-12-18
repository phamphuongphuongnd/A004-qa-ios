/**
 * Slideshow timer (§3.3): how long the current photo has been on the TV. Starts when the TV HAS the photo, not when it was
 * sent. `now` is a clock that only goes forward (Clock.mono in src/state), so a changed phone time cannot hold a photo.
 */
export const PHOTO_SECONDS = [3, 5, 10, 15, 30, 60] as const;
/** "Manual": the photo stays until Previous or Next (owner decision 18/12). Saved as this number, like the others. */
export const MANUAL = 0;
/** Every choice of S-15, S-16 and S-26, in the order shown. */
export const PHOTO_CHOICES = [...PHOTO_SECONDS, MANUAL] as const;
export type PhotoSeconds = (typeof PHOTO_CHOICES)[number];

export interface PhotoTimer {
  readonly totalMs: number;
  /** Time shown before `since`. */
  readonly shownMs: number;
  /** Running since; null = paused. */
  readonly since: number | null;
}

/** Manual: no end, so nothing moves on by itself. */
const totalOf = (seconds: number) => (seconds === MANUAL ? Infinity : seconds * 1000);
export const isManual = (t: PhotoTimer) => t.totalMs === Infinity;
export const startPhoto = (seconds: number, now: number): PhotoTimer => ({ totalMs: totalOf(seconds), shownMs: 0, since: now });
export const photoShownMs = (t: PhotoTimer, now: number) => t.shownMs + (t.since === null ? 0 : Math.max(0, now - t.since));
export const photoLeftMs = (t: PhotoTimer, now: number) => Math.max(0, t.totalMs - photoShownMs(t, now));
export const pausePhoto = (t: PhotoTimer, now: number): PhotoTimer => (t.since === null ? t : { ...t, shownMs: photoShownMs(t, now), since: null });
export const resumePhoto = (t: PhotoTimer, now: number): PhotoTimer => (t.since === null ? { ...t, since: now } : t);
/** "Speed" while a photo is up: what it was shown already counts. */
export const setPhotoSeconds = (t: PhotoTimer, seconds: number): PhotoTimer => ({ ...t, totalMs: totalOf(seconds) });

/** "About 2 min per round" (S-15). null = Manual: as long as the person wants. */
export const roundMs = (photos: number, seconds: number): number | null => (seconds === MANUAL ? null : photos * seconds * 1000);
