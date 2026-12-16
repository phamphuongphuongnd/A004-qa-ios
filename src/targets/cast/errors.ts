import { TargetError, type TargetErrorCode } from '../types';
import type { SdkMediaError } from './sdk';

const textOf = (e: unknown): string => {
  if (typeof e === 'string') return e;
  const { message, code } = (e ?? {}) as { message?: unknown; code?: unknown };
  return [message, code].filter((v) => typeof v === 'string').join(' ');
};

/** Our own newer command took its place: not a failure. 2002 cancelled, 2103 replaced. */
export const isReplaced = (e: unknown): boolean => /\b(REPLACED|CANCELED|2002|2103)\b|overrid|cancelled/i.test(textOf(e));

/** The TV did not answer, as opposed to answering "no". */
export const isSilence = (e: unknown): boolean => {
  const code = sdkErrorCode(e);
  return code === 'timeout' || code === 'unreachable';
};

/** Text of the SDK (Android: names of CastStatusCodes; iPhone: a sentence) → code. */
export function sdkErrorCode(e: unknown): TargetErrorCode {
  if (e instanceof TargetError) return e.code;
  const text = textOf(e);
  // Two codes of Play services that Google does not document, seen on the Google TV emulator (docs/lanes/L4.md):
  // 2278 the TV could not prove with its certificate that it is a Cast device; 2155 it left the list while we connected.
  if (/\b2278\b/.test(text)) return 'refused';
  if (/\b2155\b/.test(text)) return 'unreachable';
  if (/\bTIMEOUT\b|timed? ?out|\b15\b/i.test(text)) return 'timeout';
  if (/NETWORK_ERROR|No session|INTERRUPTED|SUSPENDED|\b2016\b|socket|network|connection|disconnect/i.test(text)) return 'unreachable';
  if (/NOT_ALLOWED|INVALID_REQUEST|AUTHENTICATION|APPLICATION_NOT|launch|not allowed|invalid/i.test(text)) return 'refused';
  return 'unknown';
}

export const toTargetError = (e: unknown): TargetError =>
  e instanceof TargetError ? e : new TargetError(sdkErrorCode(e), textOf(e) || undefined);

/**
 * Why the TV could not play a file. `fetched` = it read at least a byte of it: a browser-based player gives the same 104
 * ("source not supported") for a codec it lacks and for a file it could not download at all.
 */
export function mediaErrorCode(error: SdkMediaError | null, fetched: boolean | undefined): TargetErrorCode {
  if (error?.reason === 'VIDEO_DEVICE_REQUIRED' || error?.reason === 'NOT_SUPPORTED') return 'unsupported';
  const code = error?.code;
  if (code === 103 || (code !== undefined && code >= 300 && code < 400)) return 'fetchFailed';
  if (fetched === false) return 'fetchFailed';
  // 102 decode · 104 source · 110 buffer · 4xx playlist · 906 image
  if (code === 102 || code === 104 || code === 110 || code === 906 || (code !== undefined && code >= 400 && code < 500)) return 'unsupported';
  return 'unknown';
}
