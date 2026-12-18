/**
 * What the cast controller needs from the other lanes, passed in so that Jest runs it with fakes. The contracts of
 * src/targets, src/server, src/playback and src/net are used as they are; these are the ones missing there.
 */
import type { AppDb } from '@/db/types';
import type { Rotation } from '@/db/repos/resume';
import type { FormatCheck, MediaItem } from '@/media/types';
import type { LanNetwork } from '@/net/types';
import type { PlaybackHost } from '@/playback/types';
import type { Random } from '@/queue/queue';
import type { FileServer } from '@/server/types';
import type { LoadRequest, SubtitleStyle, TargetCapabilities, TargetKind, TargetProvider } from '@/targets/types';

/**
 * `now` is the phone's date (stored dates, TargetState.at). `mono` only goes forward, whatever the user does to the
 * phone's clock: every wait is measured with it.
 * Android stops JS timers while the app is in the background unless a headless JS task runs: the playback lane keeps one
 * during a session, or gives a Clock driven by native code.
 */
export interface Clock {
  now(): number;
  mono(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** notFound = E-08 · offline = E-07 (NAS or media server gone) · anything else = E-06. */
export type MediaErrorCode = 'notFound' | 'offline' | 'unreadable';
export class MediaError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'MediaError';
  }
}

/** `auto`: the only subtitle inside the video, or the file with the same name next to it (§3.5). */
export type CaptionChoice = 'auto' | 'off' | { source: 'embedded'; index: number } | { source: 'file'; uri: string; name: string };

export interface PrepareRequest {
  item: MediaItem;
  targetKind: TargetKind;
  capabilities: TargetCapabilities;
  rotation: Rotation;
  photoQuality: 'standard' | 'high';
  caption: CaptionChoice;
  /** ±60,000 in steps of 500. */
  captionOffsetMs: number;
  subtitleStyle: SubtitleStyle;
}
export interface PreparedMedia {
  /** As returned by FileServer.publish, so that FetchEvent.url can be matched. Empty for AirPlay. */
  url: string;
  mime: string;
  durationMs?: number;
  posterUrl?: string;
  caption?: LoadRequest['caption'];
  /** Unpublishes everything made for this item. Called once, when the TV no longer needs it. */
  release(): void;
}

/** Format check and URLs (lane L1: src/media + src/server). */
export interface MediaPreparer {
  /** The format table only; what this TV played before is added in tvMemory.ts. Rejects with MediaError. */
  check(item: MediaItem, signal: AbortSignal): Promise<FormatCheck>;
  /** Converts if needed (photo → JPEG, SRT → VTT) and publishes. Rejects with MediaError. */
  prepare(request: PrepareRequest, signal: AbortSignal): Promise<PreparedMedia>;
}

export interface MusicState {
  item: MediaItem | null;
  playing: boolean;
  volume: number;
}
/** Background music of a slideshow: on this phone, never on the TV; loops until `stop`. */
export interface MusicPlayer {
  start(tracks: readonly MediaItem[]): void;
  pause(): void;
  resume(): void;
  stop(): void;
  setVolume(volume: number): void;
  getState(): MusicState;
  subscribe(listener: () => void): () => void;
  /** Play / Pause meant for the cast reached the music's own media session (a headset, the lock screen). */
  onKeys?(listener: () => void): () => void;
}

export interface CastDeps {
  db: AppDb;
  clock: Clock;
  random: Random;
  providers: Partial<Record<TargetKind, TargetProvider>>;
  server: FileServer;
  host: PlaybackHost;
  media: MediaPreparer;
  music: MusicPlayer;
  network: Pick<LanNetwork, 'wifi' | 'onWifiChange'>;
  /** A failure that does not stop casting (saving, notification…): for the log, never shown. */
  onError?(where: string, error: unknown): void;
}
