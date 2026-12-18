/** Notification, lock screen, wake locks and volume keys (product.md §3.8) behind modules/tvbeam-playback (lane L6). */
import type { TargetKind } from '@/targets/types';

export interface NowPlayingInfo {
  title: string;
  tvName: string;
  /** AirPlay goes on with the phone locked; every other kind reads from this phone. */
  targetKind?: TargetKind;
  artworkUri?: string;
  playing: boolean;
  positionMs: number;
  durationMs?: number;
  canSeek: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
}
/** How the app's last run ended: an ApplicationExitInfo.REASON_* number of Android 11+ and its text. */
export interface LastExit {
  reason: number;
  description?: string | null;
}
export type MediaCommand = { type: 'play' | 'pause' | 'next' | 'previous' | 'stop' } | { type: 'seek'; positionMs: number };

export interface PlaybackHost {
  /** Starts the foreground service + Wi-Fi / CPU locks on Android; call it when the first item loads. */
  start(info: NowPlayingInfo): Promise<void>;
  update(info: NowPlayingInfo): void;
  /** Removes the notification and every lock within 2 s of "Stop casting". */
  stop(): Promise<void>;
  onCommand(listener: (command: MediaCommand) => void): () => void;
  /** While active, the phone's volume keys call the listener instead of changing the phone's volume. */
  captureVolumeKeys(onStep: (direction: 1 | -1) => void): () => void;
  /** null = not known (iPhone, Android 10 and older, builds before 19/12). */
  lastExit?(): LastExit | null;
}
