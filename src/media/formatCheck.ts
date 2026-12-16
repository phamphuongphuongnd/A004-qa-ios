/**
 * Good / May not play / Unlikely: only the table of product.md §3.4, from the profile of probe.ts. What a TV really played
 * before outranks it and is added by src/state.
 */
import type { FormatCheck, MediaKind, MediaProfile, Verdict, VerdictReason } from './types';

const GOOD_VIDEO = new Set(['h264']);
const GOOD_AUDIO = new Set(['aac', 'mp3']);
const GOOD_CONTAINERS = new Set(['mp4', 'm4a', 'mp3', 'aac']);
const HOPELESS_CONTAINERS = new Set(['avi', 'wmv', 'flv', 'rm']);
const HOPELESS_VIDEO = new Set(['prores', 'theora', 'vfw', 'protected']);

export function formatKeyOf(profile: MediaProfile | null): string {
  if (!profile) return 'unknown/-/-';
  return [profile.container, profile.videoCodec, profile.audio[0]?.codec].map((p) => p ?? '-').join('/');
}

/** Apple Music and other copy-protected files (S-04 "Protected track"). */
export const isProtected = (profile: MediaProfile | null) =>
  profile?.videoCodec === 'protected' || (!!profile?.audio.length && profile.audio.every((a) => a.codec === 'protected'));

/** Photos are always good: they are sent as a JPEG made for the screen (photo.ts). */
export function checkFormat(kind: MediaKind, profile: MediaProfile | null): FormatCheck {
  if (kind === 'photo') return { verdict: 'good', reasons: [], formatKey: 'photo/-/-', profile };
  const formatKey = formatKeyOf(profile);
  const reasons: VerdictReason[] = [];
  let verdict: Verdict = 'good';
  const add = (reason: VerdictReason, level: 'mayNotPlay' | 'unlikely') => {
    if (!reasons.includes(reason)) reasons.push(reason);
    if (verdict !== 'unlikely') verdict = level;
  };
  if (!profile?.container) add('unreadable', 'unlikely');
  else {
    const { container, videoCodec, audio } = profile;
    if (HOPELESS_CONTAINERS.has(container)) add('container', 'unlikely');
    else if (!GOOD_CONTAINERS.has(container)) add('container', 'mayNotPlay');
    if (videoCodec && !GOOD_VIDEO.has(videoCodec)) add('videoCodec', HOPELESS_VIDEO.has(videoCodec) ? 'unlikely' : 'mayNotPlay');
    // The TV picks the track (no choice in 1.0), normally the first.
    if (audio[0] && !GOOD_AUDIO.has(audio[0].codec)) add('audioCodec', 'mayNotPlay');
  }
  return { verdict, reasons, formatKey, profile };
}

/** S-18: "You may see the picture but hear no sound." */
export const mayBeSilent = (profile: MediaProfile | null) =>
  !!profile?.videoCodec && ['ac3', 'eac3', 'dts', 'truehd'].includes(profile.audio[0]?.codec ?? '');
