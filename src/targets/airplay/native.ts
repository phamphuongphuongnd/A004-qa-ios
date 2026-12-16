import { NativeModule, requireOptionalNativeModule } from 'expo';
import { VideoAirPlayButton } from 'expo-video';
import { Platform } from 'react-native';

export interface AirPlayRoute {
  active: boolean;
  /** The receiver's name, e.g. "Living Room". */
  name?: string;
  /**
   * Why it changed: `gone` = the receiver went away (off, out of reach, taken by another phone), `chosen` = somebody
   * picked another output.
   */
  reason?: 'gone' | 'chosen';
}

export interface AirPlayStatus {
  /** Given to `load`; a status about an older file is ignored. */
  id: number;
  player: 'loading' | 'playing' | 'paused' | 'buffering' | 'finished' | 'failed';
  positionMs: number;
  durationMs?: number;
  /** The picture really is on the TV, not only the sound. */
  external: boolean;
  /** NSError of the file: `AVFoundationErrorDomain:-11828`. */
  error?: string;
}

export interface AirPlayLoad {
  id: number;
  uri: string;
  startMs: number;
  video: boolean;
}

type Events = { onRoute(route: AirPlayRoute): void; onStatus(status: AirPlayStatus): void };

/** modules/tvbeam-airplay, iPhone only. */
export declare class AirPlayNative extends NativeModule<Events> {
  route(): AirPlayRoute;
  /** Resolves once the file can be played; rejects with `domain:code`. A newer load makes it resolve. */
  load(request: AirPlayLoad): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  /** false = the player gave up, usually because of a newer seek. */
  seek(positionMs: number): Promise<boolean>;
  /** Nothing on the TV any more; the route stays. */
  stop(): Promise<void>;
  /** Frees the player and the audio session. */
  release(): Promise<void>;
}

/** null on Android, in Jest and on the web. */
export const native = Platform.OS === 'ios' ? requireOptionalNativeModule<AirPlayNative>('TVBeamAirPlay') : null;

/**
 * Apple's own AirPlay button (expo-video's AVRoutePickerView): the only allowed way to open the list of receivers.
 * With `tint="transparent"` it can lie on top of a whole row ("AirPlay" in S-10). null where there is no AirPlay.
 */
export const AirPlayButton: typeof VideoAirPlayButton | null = native ? VideoAirPlayButton : null;
