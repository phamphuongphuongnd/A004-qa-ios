/**
 * Slideshow timer (§3.3): how long the current photo has been on the TV. Starts when the TV HAS the photo, not when it was
 * sent. `now` is a clock that only goes forward (Clock.mono in src/state), so a changed phone time cannot hold a photo.
 */
export const PHOTO_SECONDS = [3, 5, 10, 15, 30, 60] as const;
export type PhotoSeconds = (typeof PHOTO_SECONDS)[number];

export interface PhotoTimer {
  readonly totalMs: number;
  /** Time shown before `since`. */
  readonly shownMs: number;
  /** Running since; null = paused. */
  readonly since: number | null;
}

export const startPhoto = (seconds: number, now: number): PhotoTimer => ({ totalMs: seconds * 1000, shownMs: 0, since: now });
export const photoShownMs = (t: PhotoTimer, now: number) => t.shownMs + (t.since === null ? 0 : Math.max(0, now - t.since));
export const photoLeftMs = (t: PhotoTimer, now: number) => Math.max(0, t.totalMs - photoShownMs(t, now));
export const pausePhoto = (t: PhotoTimer, now: number): PhotoTimer => (t.since === null ? t : { ...t, shownMs: photoShownMs(t, now), since: null });
export const resumePhoto = (t: PhotoTimer, now: number): PhotoTimer => (t.since === null ? { ...t, since: now } : t);
/** "Speed" while a photo is up: what it was shown already counts. */
export const setPhotoSeconds = (t: PhotoTimer, seconds: number): PhotoTimer => ({ ...t, totalMs: seconds * 1000 });

/** "About 2 min per round" (S-15). */
export const roundMs = (photos: number, seconds: number) => photos * seconds * 1000;
