/**
 * The part of the Google Cast SDK TVBeam uses, behind an interface so that Jest runs the sessions against a fake TV.
 * Everything from `react-native-google-cast` stays in `nativeSdk.ts`.
 */
export interface SdkDevice {
  id: string;
  name: string;
  model?: string;
  ip?: string;
  /** false = a speaker, a display-less group. undefined = the SDK does not say. */
  screen?: boolean;
  /** false = seen through Google's "nearby" guest mode: it could never read a file from this phone. */
  local?: boolean;
}

/** `error` = the SDK's text for why; missing when somebody simply stopped casting. */
export type SdkSessionEvent =
  | { type: 'starting' | 'started' | 'suspended' | 'resuming' | 'resumed' | 'ending' }
  | { type: 'startFailed' | 'ended'; error?: string };

export interface SdkMediaStatus {
  player: 'idle' | 'loading' | 'buffering' | 'playing' | 'paused' | null;
  idleReason?: 'cancelled' | 'error' | 'finished' | 'interrupted';
  positionMs: number;
  durationMs?: number;
  /** What was sent with the load; undefined when another app's media is on. */
  loadId?: string;
  /** Anything at all is on: with no `loadId` it is somebody else's. */
  hasMedia: boolean;
}

/** Android only, from modules/tvbeam-cast: react-native-google-cast drops it. Codes: Cast "Web Receiver error codes". */
export interface SdkMediaError {
  type?: string;
  reason?: string;
  code?: number;
}

export interface SdkTextStyle {
  foregroundColor: string;
  backgroundColor: string;
  edgeType: 'none' | 'outline';
  edgeColor: string;
  fontScale: number;
  fontGenericFamily: 'sansSerif';
  windowType: 'none';
}

export interface SdkLoad {
  loadId: string;
  url: string;
  mime: string;
  startMs: number;
  durationMs?: number;
  metadata: {
    type: 'photo' | 'movie' | 'musicTrack';
    title: string;
    subtitle?: string;
    artist?: string;
    albumTitle?: string;
    images?: { url: string }[];
  };
  caption?: { trackId: number; url: string; mime: string; language: string; name: string; style: SdkTextStyle };
}

export interface CastSdk {
  /** false: no Google Play services, or too old for Cast; nothing else here may be called then. */
  usable(): Promise<boolean>;
  startDiscovery(): Promise<void>;
  stopDiscovery(): Promise<void>;
  devices(): Promise<SdkDevice[]>;
  onDevices(listener: (devices: SdkDevice[]) => void): () => void;

  /** A session exists or is being made, whoever asked for it. */
  busy(): Promise<boolean>;
  /** false = this device is not in the SDK's list now. Success is reported by `started`. */
  startSession(deviceId: string): Promise<boolean>;
  endSession(stopReceiver: boolean): Promise<void>;
  onSession(listener: (event: SdkSessionEvent) => void): () => void;
  connectedDevice(): Promise<SdkDevice | null>;

  volume(): Promise<{ level: number; muted: boolean }>;
  setVolume(level: number): Promise<void>;
  setMuted(muted: boolean): Promise<void>;

  load(request: SdkLoad): Promise<void>;
  /** Asks the TV now: rejects when it does not answer. */
  refresh(): Promise<SdkMediaStatus | null>;
  onStatus(listener: (status: SdkMediaStatus | null) => void): () => void;
  onMediaError(listener: (error: SdkMediaError) => void): () => void;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  stop(): Promise<void>;
  setTracks(trackIds: number[]): Promise<void>;
  setTextStyle(style: SdkTextStyle): Promise<void>;
}
