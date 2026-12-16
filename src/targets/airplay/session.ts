import type { MediaItem } from '@/media/types';

import { AwakeClock } from '../dlna/awakeClock';
import { LOST_MS } from '../lost';
import {
  TargetError,
  type EndReason,
  type LoadRequest,
  type TargetCapabilities,
  type TargetDevice,
  type TargetErrorCode,
  type TargetSession,
  type TargetState,
} from '../types';
import type { AirPlayNative, AirPlayRoute, AirPlayStatus } from './native';

export interface SessionDeps {
  /** Files picked in an earlier run must be opened again before iOS lets the player read them. */
  stillOpens(item: MediaItem): Promise<'yes' | 'gone' | 'unreachable'>;
  now?: () => number;
}

const LOAD_TIMEOUT_MS = 30_000;

/** The photo row of product.md §1.1: iOS sends video and music only; photos need Screen Mirroring. */
const CAPS: TargetCapabilities = {
  photo: false,
  video: true,
  audio: true,
  seek: true,
  // AVPlayer's volume does not reach the TV; the phone's own volume buttons do, by iOS.
  volume: false,
  // Only what is inside the film, chosen by the player: nothing of ours can be added.
  subtitles: 'none',
  rotateVideo: false,
};

/** `domain:code` of AVFoundation and friends. */
export function airPlayErrorCode(e: unknown): TargetErrorCode {
  if (e instanceof TargetError) return e.code;
  const text = e instanceof Error ? e.message : String(e ?? '');
  // Cannot decode · decoder not found · format not recognized · protected · not playable · incompatible with AirPlay
  if (/AVFoundationErrorDomain:-118(21|28|31|33|35|38|48)\b/.test(text)) return 'unsupported';
  if (/NSURLErrorDomain:-1001\b/.test(text)) return 'timeout';
  if (/NSURLErrorDomain|AVFoundationErrorDomain:-11849|NSPOSIXErrorDomain|NSCocoaErrorDomain:(4|257|260)\b|ERR_GONE/.test(text)) return 'fetchFailed';
  return 'unknown';
}

/**
 * AirPlay: iOS finds and connects the receiver, AVPlayer on this phone plays the file through it. No server, so it goes
 * on with the app in the background. When the receiver leaves, the film must NOT continue on the phone's own speaker:
 * the native side pauses at once, and this class decides what it means.
 */
export class AirPlaySession implements TargetSession {
  readonly capabilities = CAPS;
  readonly device: TargetDevice;
  private state: TargetState;
  private readonly listeners = new Set<(s: TargetState) => void>();
  private generation = 0;
  private playing: { id: number; request: LoadRequest; since: number; started: boolean; done: boolean } | null = null;
  private seekTo: number | null = null;
  private lostSince: number | null = null;
  private resumeAfterGap = false;
  private closed = false;
  private readonly clock: AwakeClock;
  private readonly now: () => number;
  private readonly off: (() => void)[];
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    device: TargetDevice,
    private readonly native: AirPlayNative,
    private readonly deps: SessionDeps,
  ) {
    this.device = device;
    this.now = deps.now ?? Date.now;
    this.clock = new AwakeClock(this.now, () => {});
    this.state = { connection: 'connected', player: 'idle', positionMs: 0, at: this.now() };
    const subs = [native.addListener('onRoute', (r) => this.onRoute(r)), native.addListener('onStatus', (s) => this.onStatus(s))];
    this.off = subs.map((s) => () => s.remove());
    this.timer = setInterval(() => this.tick(), 1_000);
  }

  getState(): TargetState {
    return this.state;
  }
  subscribe(listener: (state: TargetState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async load(request: LoadRequest): Promise<void> {
    this.mustBeOpen();
    const { item } = request;
    if (item.kind === 'photo') throw new TargetError('unsupported', 'AirPlay does not take photos from an app');
    const id = ++this.generation;
    const p = { id, request, since: this.clock.awake(), started: false, done: false };
    this.playing = p;
    this.seekTo = null;
    this.set({ player: 'loading', positionMs: request.startMs, durationMs: request.durationMs, error: undefined });
    const stale = () => this.playing !== p || this.closed;
    try {
      if (item.source === 'files' && (await this.deps.stillOpens(item)) !== 'yes') throw new TargetError('fetchFailed', 'the file is gone');
      if (!stale()) await this.native.load({ id, uri: item.uri, startMs: request.startMs, video: item.kind === 'video' });
    } catch (e) {
      if (!stale()) this.fail(airPlayErrorCode(e));
      if (this.playing === p && !this.closed) throw new TargetError(airPlayErrorCode(e), e instanceof Error ? e.message : undefined);
    }
    if (this.closed) throw new TargetError('unreachable', 'the session has ended');
    // Reported by the player before `load` came back.
    if (this.playing === p && this.state.player === 'failed') throw new TargetError(this.state.error ?? 'unknown');
  }

  async play(): Promise<void> {
    this.mustPlay();
    await this.native.play();
  }

  async pause(): Promise<void> {
    this.mustPlay();
    this.resumeAfterGap = false;
    await this.native.pause();
  }

  async seek(positionMs: number): Promise<void> {
    this.mustPlay();
    const { durationMs } = this.state;
    const ms = Math.round(Math.max(0, durationMs ? Math.min(positionMs, durationMs - 1_000) : positionMs));
    this.seekTo = ms;
    this.set({ positionMs: ms });
    try {
      await this.native.seek(ms);
    } finally {
      if (this.seekTo === ms) this.seekTo = null;
    }
  }

  async stop(): Promise<void> {
    this.mustBeOpen();
    this.generation++;
    this.playing = null;
    this.set({ player: 'idle', positionMs: 0, durationMs: undefined, error: undefined });
    await this.native.stop();
  }

  async setVolume(): Promise<void> {
    throw new TargetError('refused', 'the TV controls its own volume');
  }
  async setMuted(): Promise<void> {
    throw new TargetError('refused', 'the TV controls its own volume');
  }

  async end(): Promise<void> {
    await this.close('user');
  }

  // ---------------------------------------------------------------- what iOS says

  private onStatus(s: AirPlayStatus): void {
    const p = this.playing;
    if (!p || p.done || s.id !== p.id || this.closed) return;
    if (s.player === 'failed') return this.fail(airPlayErrorCode(s.error));
    const durationMs = s.durationMs || this.state.durationMs;
    if (s.player === 'finished') {
      p.done = true;
      return this.set({ player: 'finished', positionMs: durationMs ?? s.positionMs, durationMs });
    }
    // The pause of a lost receiver is ours, not the user's.
    if (this.lostSince !== null) return;
    if (s.player === 'playing' || s.player === 'paused') p.started = true;
    const player = s.player === 'buffering' && !p.started ? 'loading' : s.player;
    this.set({ player, positionMs: this.seekTo ?? s.positionMs, durationMs });
  }

  private onRoute(r: AirPlayRoute): void {
    if (this.closed) return;
    if (r.active) {
      if (this.lostSince === null) return;
      this.lostSince = null;
      this.set({ connection: 'connected' });
      if (this.resumeAfterGap && this.playing && !this.playing.done) void this.native.play().catch(() => {});
      this.resumeAfterGap = false;
      return;
    }
    // "iPhone" picked in Control Center: that is how people stop AirPlay.
    if (r.reason !== 'gone') return void this.close('takenOver');
    if (this.lostSince !== null) return;
    this.lostSince = this.clock.awake();
    this.resumeAfterGap = ['playing', 'buffering', 'loading'].includes(this.state.player);
    this.set({ connection: 'reconnecting' });
  }

  private tick(): void {
    const now = this.clock.awake();
    if (this.lostSince !== null) {
      if (this.native.route().active) this.onRoute({ active: true });
      else if (now - this.lostSince >= LOST_MS) void this.close('lost');
      return;
    }
    const p = this.playing;
    if (p && !p.started && !p.done && now - p.since >= LOAD_TIMEOUT_MS) {
      this.fail('timeout');
      void this.native.stop().catch(() => {});
    }
  }

  // ---------------------------------------------------------------- plumbing

  private fail(error: TargetErrorCode): void {
    if (this.playing) this.playing.done = true;
    this.set({ player: 'failed', error });
  }

  private async close(reason: EndReason): Promise<void> {
    if (this.closed) return;
    this.set({ connection: 'ended', endReason: reason, player: 'idle' });
    this.closed = true;
    this.generation++;
    clearInterval(this.timer);
    this.clock.stop();
    this.off.forEach((f) => f());
    await this.native.release().catch(() => {});
  }

  private mustBeOpen(): void {
    if (this.closed) throw new TargetError('unreachable', 'the session has ended');
  }

  private mustPlay(): void {
    this.mustBeOpen();
    if (!this.playing || this.playing.done) throw new TargetError('refused', 'nothing is loaded');
    if (this.lostSince !== null) throw new TargetError('unreachable', 'reconnecting');
  }

  private set(patch: Partial<TargetState>): void {
    if (this.closed) return;
    this.state = { ...this.state, ...patch, at: patch.positionMs === undefined ? this.state.at : this.now() };
    for (const fn of [...this.listeners]) fn(this.state);
  }
}
