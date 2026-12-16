/**
 * Targets (CONTEXT.md): Cast, DLNA, AirPlay, Browser behind one contract. The phone owns the queue for every kind
 * (product.md §3.1), so a session only ever plays ONE item. Owner: coordinator — lanes implement it, ask before changing.
 */
import type { MediaItem } from '@/media/types';

export type TargetKind = 'cast' | 'dlna' | 'airplay' | 'browser';

export interface TargetDevice {
  /** Unique within its kind and stable across searches: Cast device id, UPnP UDN, `browser`, `airplay`. */
  id: string;
  kind: TargetKind;
  name: string;
  brand?: string;
  model?: string;
  ip?: string;
  /** DLNA device description; lets a remembered TV reconnect without a search. */
  descriptionUrl?: string;
}

export interface TargetCapabilities {
  photo: boolean;
  video: boolean;
  audio: boolean;
  seek: boolean;
  /** false = "This TV controls its own volume." */
  volume: boolean;
  subtitles: 'styled' | 'plain' | 'none';
  rotateVideo: boolean;
}

export interface SubtitleStyle {
  size: 'small' | 'medium' | 'large';
  background: 'none' | 'dim' | 'black';
}

export interface LoadRequest {
  item: MediaItem;
  /** URL on the phone's server (src/server). AirPlay plays `item.uri` itself and gets an empty string. */
  url: string;
  mime: string;
  title: string;
  subtitle?: string;
  posterUrl?: string;
  startMs: number;
  durationMs?: number;
  /** Already converted to WebVTT (or SRT for DLNA) and shifted by the user's offset. */
  caption?: { url: string; mime: string; language?: string; style: SubtitleStyle };
  /** Browser only. */
  rotation?: 0 | 90 | 180 | 270;
}

export type ConnectionState = 'connected' | 'reconnecting' | 'ended';
/**
 * Why a session ended: `user` (Stop casting / Disconnect), `takenOver` (another app or the TV's own remote — not an
 * error), `lost` (`LOST_MS` without an answer, E-04), `networkChanged` (E-03).
 */
export type EndReason = 'user' | 'takenOver' | 'lost' | 'networkChanged';
export type PlayerState = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'finished' | 'failed';

export interface TargetState {
  connection: ConnectionState;
  endReason?: EndReason;
  player: PlayerState;
  /** Measured at `at` (Date.now()); the player screen extrapolates between updates. */
  positionMs: number;
  at: number;
  durationMs?: number;
  /** 0…1; undefined when the TV does not tell. */
  volume?: number;
  muted?: boolean;
  error?: TargetErrorCode;
}

export type TargetErrorCode = 'unsupported' | 'fetchFailed' | 'timeout' | 'refused' | 'unreachable' | 'unknown';
export class TargetError extends Error {
  constructor(
    readonly code: TargetErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'TargetError';
  }
}

export interface TargetSession {
  readonly device: TargetDevice;
  readonly capabilities: TargetCapabilities;
  getState(): TargetState;
  /** Called on every change, at least once a second while playing. Returns the unsubscribe function. */
  subscribe(listener: (state: TargetState) => void): () => void;
  /** Resolves once the TV accepted the item (it may still be loading); rejects with TargetError. */
  load(request: LoadRequest): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  /** Stops the picture and keeps the session. */
  stop(): Promise<void>;
  setVolume(volume: number): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  setSubtitleStyle?(style: SubtitleStyle): Promise<void>;
  setRotation?(degrees: 0 | 90 | 180 | 270): Promise<void>;
  /** Stops and releases everything; idempotent, never rejects. */
  end(): Promise<void>;
}

/** `needsPermission` = local network not allowed: say so, never "No TVs found" (product.md §6). */
export type Availability = 'ready' | 'noWifi' | 'needsPermission' | 'notOnThisPhone';

export interface TargetProvider {
  readonly kind: TargetKind;
  /** How long `connect` may take; left out = the usual 15 s. null = it waits for the user, until `signal` aborts. */
  readonly connectTimeoutMs?: number | null;
  availability(): Promise<Availability>;
  /**
   * Reports devices as they answer (the same id may come again with more detail) until `signal` aborts. `known`:
   * remembered TVs to ask directly as well, for a provider that can (DLNA).
   */
  discover(onFound: (device: TargetDevice) => void, signal: AbortSignal, known?: readonly TargetDevice[]): Promise<void>;
  /** "Enter IP address": the device at this address, or null when nothing of this kind answers. */
  probe?(ip: string, signal: AbortSignal): Promise<TargetDevice | null>;
  connect(device: TargetDevice, signal: AbortSignal): Promise<TargetSession>;
}
