import { LanHttpError } from '@/net/http';
import { UpnpError } from '@/net/upnp/soap';

import { TargetError, type TargetErrorCode } from '../types';

/** UPnP AVTransport / control error numbers → what the app can tell the user. Unlisted = `unknown`. */
const CODES: Record<number, TargetErrorCode> = {
  704: 'unsupported', // format not supported for playback
  714: 'unsupported', // illegal MIME type
  715: 'fetchFailed', // content busy
  716: 'fetchFailed', // resource not found
  401: 'refused', // no such action
  402: 'refused', // bad arguments
  602: 'refused', // optional action not implemented
  606: 'refused', // not authorized: Samsung before "Allow" is pressed on the TV
  701: 'refused', // not possible in this state
  705: 'refused', // transport locked
  710: 'refused', // seek mode not supported
  711: 'refused', // illegal seek target
  801: 'refused',
};

export function toTargetError(e: unknown): TargetError {
  if (e instanceof TargetError) return e;
  if (e instanceof UpnpError) {
    const byStatus: TargetErrorCode = e.httpStatus >= 400 && e.httpStatus < 500 ? 'refused' : 'unknown';
    return new TargetError(e.code ? (CODES[e.code] ?? 'unknown') : byStatus, e.message);
  }
  if (e instanceof LanHttpError) return new TargetError(e.kind === 'timeout' ? 'timeout' : 'unreachable', e.message);
  return new TargetError('unknown', e instanceof Error ? e.message : String(e));
}

/** The TV did not answer at all, as opposed to answering "no". */
export const isSilence = (e: unknown): boolean => e instanceof LanHttpError && e.kind !== 'aborted';
/** It may still be there: the answer is only not in time. */
export const isLate = (e: unknown): boolean => e instanceof LanHttpError && e.kind === 'timeout';
export const isFault = (e: unknown, ...codes: number[]): boolean =>
  e instanceof UpnpError && (codes.length === 0 || codes.includes(e.code));
