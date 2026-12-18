/** Small decisions of product.md as pure functions, used by the controller and by lists. */
import type { TestResult } from '@/db/schema';
import type { LastExit } from '@/playback/types';
import type { FormatCheck, MediaItem } from '@/media/types';

const MIN = 60_000;
export const RESUME_MIN_DURATION_MS = 10 * MIN;
export const RESUME_MIN_POSITION_MS = MIN;
export const RESUME_DONE = 0.95;

/** §3.8b: videos and tracks of 10 min or more; nothing under 1 min seen; past 95 % = seen, forget the position. */
export function resumeAction(item: MediaItem, positionMs: number, durationMs: number | undefined): 'save' | 'clear' | 'keep' {
  if (item.kind === 'photo' || !durationMs || durationMs < RESUME_MIN_DURATION_MS) return 'keep';
  if (positionMs > durationMs * RESUME_DONE) return 'clear';
  return positionMs < RESUME_MIN_POSITION_MS ? 'keep' : 'save';
}

/** §3.4: what really happened on this TV outranks the format table. */
export function checkForTv(check: FormatCheck, playedBefore: boolean | null, test: TestResult | null, item: MediaItem): FormatCheck {
  if (playedBefore === true) return { ...check, verdict: 'good', reasons: [] };
  if (playedBefore === false || test?.[item.kind] === false) {
    return {
      ...check,
      verdict: check.verdict === 'good' ? 'mayNotPlay' : check.verdict,
      reasons: check.reasons.includes('failedBefore') ? check.reasons : [...check.reasons, 'failedBefore'],
    };
  }
  return check;
}

/**
 * "Casting stops when the screen is off?" is about the phone ending the app to save battery (§3.8, S-12). Not when the
 * person ended it (Recents, Force stop), an update or a crash did (U-01: it came after every such end of a cast). Not known
 * (Android 10 and older): said as before.
 */
export function endedByThePhone(exit: LastExit | null | undefined): boolean {
  if (!exit) return true;
  if (BY_THE_PERSON_OR_THE_APP.has(exit.reason)) return false;
  // Swiped away from Recents: "remove task".
  return !(exit.reason === OTHER && /remove task/i.test(exit.description ?? ''));
}
/** ApplicationExitInfo.REASON_*: exit self, crash, native crash, ANR, start failed, permission changed, user requested, user stopped, dependency died, package state, package updated. */
const BY_THE_PERSON_OR_THE_APP = new Set([1, 4, 5, 6, 7, 8, 10, 11, 12, 15, 16]);
const OTHER = 13;
