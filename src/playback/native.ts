import { requireNativeModule } from 'expo';

export interface NativeNowPlaying {
  title: string;
  subtitle: string;
  artworkUri?: string;
  playing: boolean;
  positionMs: number;
  durationMs?: number;
  canSeek: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  /** iPhone only: the screen stays on. */
  keepAwake: boolean;
}

/** modules/tvbeam-playback (Kotlin, Swift). */
export interface NativePlayback {
  /** false = the app is in the background and Android refused; tried again when the app is opened. */
  start(info: NativeNowPlaying, labels: Record<'channel' | 'previous' | 'play' | 'pause' | 'next' | 'stop', string>): Promise<boolean>;
  update(info: NativeNowPlaying): Promise<void>;
  stop(): Promise<void>;
  /** Does nothing on iPhone. */
  setVolumeKeys(on: boolean): void;
  addListener(event: 'onCommand', listener: (e: { type: string; positionMs?: number | null }) => void): { remove(): void };
  addListener(event: 'onVolumeKey', listener: (e: { step: number }) => void): { remove(): void };
  /** Android only, and only in builds from 18/12 on: src/platform/timers.ts checks that they are there. */
  setTimer?(id: number, ms: number): void;
  clearTimer?(id: number): void;
  /** Android 11+, builds from 19/12 on. */
  lastExit?(): { reason: number; description?: string | null } | null;
  addListener(event: 'onTimer', listener: (e: { id: number }) => void): { remove(): void };
}

export const nativePlayback = () => requireNativeModule<NativePlayback>('TvbeamPlayback');
