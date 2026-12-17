import type { FormatCheck, MediaItem, MediaKind, MediaProfile } from '@/media/types';
import type { Queue, Repeat } from '@/queue/queue';
import type { TargetCapabilities, TargetDevice, TargetErrorCode } from '@/targets/types';

import type { CaptionChoice } from './ports';

export type CastPhase = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
/**
 * `idle` nothing on the TV · `finished` "Queue finished" · `failed` this item could not play (see `problem`) · `stopped`
 * casting stopped by itself: 3 failures in a row, or the TV's own remote.
 */
export type PlayStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'finished' | 'failed' | 'stopped';

/** product.md §5.1. `takenOver` = "Casting was stopped on the TV." (not an error) · `localNetwork` = S-10 permission text. */
export type ProblemCode = 'E-01' | 'E-03' | 'E-04' | 'E-05' | 'E-06' | 'E-07' | 'E-08' | 'E-09' | 'takenOver' | 'localNetwork';
export interface Problem {
  code: ProblemCode;
  tvName: string | null;
  item: MediaItem | null;
  /** Why the item did not play, when known. `kindNotSupported`: photos over AirPlay. */
  reason?: TargetErrorCode | 'unreadable' | 'kindNotSupported';
  /** For "It may not support HEVC video." */
  check?: FormatCheck;
  /** The next item starts by itself in 3 s. */
  autoSkip: boolean;
  /** With `autoSkip`: when it starts (`Clock.mono`). "Next item in 3 s": `useNextItemIn()`. */
  nextAtMono: number | null;
  /** 3 items in a row failed: casting stopped, suggest "Test my TV". */
  tooMany: boolean;
}

/** Questions the screen must put to the user before anything is sent; nothing changes on the TV until answered. */
export type CastPrompt =
  | { type: 'format'; item: MediaItem; check: FormatCheck }
  | { type: 'resume'; item: MediaItem; positionMs: number; durationMs: number };

export interface ConnectedTv {
  /** Row in `devices`. */
  deviceId: string;
  name: string;
  target: TargetDevice;
  capabilities: TargetCapabilities;
}

/** Something to say once, as a toast, wherever the person is; then `clearNotice()`. Not an error. */
export type CastNotice = 'sleepEnded';

export interface CastSnapshot {
  phase: CastPhase;
  /** Set while connected or reconnecting. */
  tv: ConnectedTv | null;
  /** Name of the TV being connected to. */
  connectingTo: string | null;
  /** Something was chosen while no TV is connected: it plays once one is. */
  waitingForTv: boolean;
  queue: Queue;
  status: PlayStatus;
  problem: Problem | null;
  /** "Sleep timer ended. Casting stopped." */
  notice: CastNotice | null;
  prompt: CastPrompt | null;
  /** What the file holds (audio tracks, subtitles inside it): from the format check of the item on the TV. null = not read yet, or no item. */
  profile: MediaProfile | null;
  /** The last cast was cut because the app was ended in the middle of it, for the first time: "Casting stops when the screen is off?" (S-12, Android). Away with `batteryHintDone()`. */
  batteryHint: boolean;
  /** The item whose format is being read before playing (spinner on its card). */
  checking: MediaItem | null;
  /** 0…1; undefined = the TV does not tell. */
  volume: number | undefined;
  /** Grows with every press of the phone's volume buttons: shows the floating bar (product.md §4.2). */
  volumeKeys: number;
  muted: boolean;
  /** Seconds per photo of this session (S-16 "Speed"). */
  photoSeconds: number;
  sleep: { mode: 'minutes' | 'endOfItem'; minutesLeft: number | null; warning: boolean } | null;
  caption: CaptionChoice;
  captionOffsetMs: number;
  /** Background music was chosen for this slideshow (its state: MusicPlayer). */
  hasMusic: boolean;
}

/** Kept apart from the snapshot: it changes every second. Between changes the screen adds `mono() - atMono` while running. */
export interface CastProgress {
  positionMs: number;
  durationMs: number | undefined;
  atMono: number;
  running: boolean;
}

export interface CastOptions {
  /** The item tapped; left out = the first one (or any, with shuffle). */
  startIndex?: number;
  shuffle?: boolean;
  repeat?: Repeat;
  /** "Start slideshow" (S-15). */
  slideshow?: { seconds: number; music?: readonly MediaItem[] };
}
export interface CastResult {
  /**
   * `needsTv`: open S-10; it plays by itself once connected. `empty`: an empty list. `locked`: every track is protected,
   * "None of these tracks can be cast." With the last two nothing changes on the TV or in the queue.
   */
  result: 'started' | 'needsTv' | 'empty' | 'locked';
  /** "Only the first 5,000 items were added." */
  truncated: boolean;
}
/** `confirmSwitch`: ask "Switch to …?", then call again with `confirmed`. */
export type ConnectResult = 'connected' | 'confirmSwitch' | 'failed' | 'cancelled';

export const supports = (c: TargetCapabilities, kind: MediaKind) => c[kind];
