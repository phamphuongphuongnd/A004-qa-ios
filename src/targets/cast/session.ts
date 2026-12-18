import type { LanNetwork, WifiState } from '@/net/types';

import { AwakeClock } from '../dlna/awakeClock';
import { LOST_MS } from '../lost';
import {
  TargetError,
  type EndReason,
  type LoadRequest,
  type SubtitleStyle,
  type TargetCapabilities,
  type TargetDevice,
  type TargetErrorCode,
  type TargetSession,
  type TargetState,
} from '../types';
import { isReplaced, isSilence, mediaErrorCode, sdkErrorCode, toTargetError } from './errors';
import type { CastHub } from './hub';
import { CAPTION_TRACK, toLoad, toTextStyle } from './media';
import type { CastSdk, SdkDevice, SdkMediaError, SdkMediaStatus, SdkSessionEvent } from './sdk';
import { clearTimeout, setTimeout, type TimerHandle } from '@/platform/timers';

export interface SessionDeps {
  net: Pick<LanNetwork, 'onWifiChange'>;
  wifi: WifiState;
  /** Did the TV read anything of this file since it was sent? undefined = not known. */
  fetched?(url: string): boolean | undefined;
  now?: () => number;
}

const LOAD_TIMEOUT_MS = 30_000;
const SEEK_SETTLE_MS = 3_000;
const VOLUME_SETTLE_MS = 1_500;
/** Dragging the slider: the SDK answers before the TV has heard it, so the pace is ours. */
const VOLUME_PACE_MS = 100;
/** The reason for a failed load comes in a separate message, just before or just after. */
const REASON_WAIT_MS = 300;

interface Playing {
  id: string;
  request: LoadRequest;
  acceptedAt: number;
  /** The SDK has answered the load: tracks and text style can be set. */
  answered: boolean;
  /** The TV named our item. */
  seen: boolean;
  startedAt: number | null;
  done: boolean;
  durationMs?: number;
  seek: { to: number; until: number } | null;
  error: SdkMediaError | null;
  emptyReads: number;
  style?: SubtitleStyle;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let sessions = 0;

/**
 * One Cast device playing Google's Default Media Receiver. The TV's own messages drive the state; once a second it is
 * asked as well, so the position is always one the TV reported, never the SDK's guess (the player relies on that to
 * notice a black screen, E-09).
 */
export class CastSession implements TargetSession {
  private state: TargetState;
  private caps: TargetCapabilities;
  private readonly screen: boolean;
  private readonly listeners = new Set<(s: TargetState) => void>();
  private readonly tag: string;
  private playing: Playing | null = null;
  private generation = 0;
  /** Somebody else's media is on the TV now. */
  private foreign = false;
  private suspended = false;
  private silentSince: number | null = null;
  private rejoining = false;
  /** The SDK has dropped the session while we still hope to get it back. */
  private gone = false;
  private pollTimer: TimerHandle | undefined;
  private readonly clock: AwakeClock;
  private readonly now: () => number;
  private readonly ended = new AbortController();
  private readonly off: (() => void)[];
  private networkId: string | undefined;
  private wifiUp: boolean;
  private volumeSentAt = 0;
  private volumeCheck: { before: number; want: number; at: number } | null = null;
  private volumeIgnored = 0;
  private readonly sdk: CastSdk;

  constructor(
    readonly device: TargetDevice,
    private readonly hub: CastHub,
    found: SdkDevice,
    volume: { level: number; muted: boolean } | null,
    private readonly deps: SessionDeps,
  ) {
    this.sdk = hub.sdk;
    this.now = deps.now ?? Date.now;
    this.tag = `${this.now().toString(36)}-${++sessions}`;
    this.screen = found.screen !== false;
    this.caps = {
      photo: this.screen,
      video: this.screen,
      audio: true,
      seek: true,
      volume: true,
      subtitles: this.screen ? 'styled' : 'none',
      rotateVideo: false,
    };
    this.state = { connection: 'connected', player: 'idle', positionMs: 0, at: this.now(), volume: volume?.level, muted: volume?.muted };
    this.networkId = deps.wifi.networkId;
    this.wifiUp = deps.wifi.connected;
    this.clock = new AwakeClock(this.now, () => {});
    this.off = [
      this.sdk.onStatus((s) => this.observe(s)),
      this.sdk.onMediaError((e) => {
        if (this.playing) this.playing.error = e;
      }),
      deps.net.onWifiChange((w) => this.onWifi(w)),
    ];
    this.schedule(1_000);
  }

  get capabilities(): TargetCapabilities {
    return this.caps;
  }
  getState(): TargetState {
    return this.state;
  }
  subscribe(listener: (state: TargetState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---------------------------------------------------------------- commands

  /** Resolves as soon as the TV shows our item in any state, or the SDK says the load is done. Replaced = resolves. */
  async load(request: LoadRequest): Promise<void> {
    this.mustBeOpen();
    const { kind } = request.item;
    if (!this.screen && kind !== 'audio') throw new TargetError('unsupported', 'this speaker has no screen');
    const generation = ++this.generation;
    const photo = kind === 'photo';
    const p: Playing = {
      id: `${this.tag}-${generation}`,
      request,
      acceptedAt: this.clock.awake(),
      answered: false,
      seen: false,
      startedAt: null,
      done: false,
      durationMs: photo ? undefined : request.durationMs,
      seek: null,
      error: null,
      emptyReads: 0,
      style: request.caption?.style,
    };
    this.playing = p;
    this.caps = { ...this.caps, seek: !photo };
    this.set({ player: 'loading', positionMs: photo ? 0 : request.startMs, durationMs: p.durationMs, error: undefined });

    const sent = this.sdk.load(toLoad(request, p.id)).then(
      () => this.onLoaded(p),
      (e: unknown) => this.onLoadError(p, e),
    );
    let off = () => {};
    const shown = new Promise<void>((resolve) => {
      off = this.subscribe(() => {
        if (p.seen || p.done || this.playing !== p) resolve();
      });
    });
    try {
      await Promise.race([sent, shown]);
    } finally {
      off();
    }
    // Reported already, and whoever waits for this item wants to know.
    if (this.playing === p && this.state.player === 'failed') throw new TargetError(this.state.error ?? 'unknown');
    if (this.closed) throw new TargetError('unreachable', 'the session has ended');
    this.schedule(500);
  }

  private async onLoaded(p: Playing): Promise<void> {
    p.answered = true;
    if (this.playing !== p || this.closed) return;
    this.onAlive();
    if (!p.request.caption || p.request.item.kind !== 'video') return;
    // react-native-google-cast leaves the active tracks out of the load (and on iPhone the style too).
    const quietly = async (job: () => Promise<void>) => {
      for (let i = 0; i < 2 && this.playing === p && !p.done; i++) {
        try {
          return await job();
        } catch {
          await sleep(500);
        }
      }
    };
    void (async () => {
      await quietly(() => this.sdk.setTracks([CAPTION_TRACK]));
      await quietly(() => this.sdk.setTextStyle(toTextStyle(p.style!)));
    })();
  }

  private async onLoadError(p: Playing, e: unknown): Promise<void> {
    if (this.playing !== p || this.closed || p.done) return;
    p.answered = true;
    if (isReplaced(e)) {
      // Not by us: another phone loaded something into the same player, which the TV's status shows next.
      if (p.seen) return;
      if (!this.foreign) await sleep(REASON_WAIT_MS);
      if (this.playing !== p || p.done || this.closed) return;
      return this.foreign ? void this.close('takenOver') : this.fail(p, 'refused');
    }
    const code = sdkErrorCode(e);
    // The SDK stops waiting before a slow TV is done; if the item has shown up, the TV's own state counts.
    if (code === 'timeout' && p.seen) return;
    if (isSilence(e) && code !== 'timeout') this.onSilence();
    if (code !== 'unknown') return this.fail(p, code);
    if (!p.error) await sleep(REASON_WAIT_MS);
    if (this.playing === p && !p.done) this.fail(p, this.whyFailed(p));
  }

  private whyFailed(p: Playing): TargetErrorCode {
    return mediaErrorCode(p.error, this.deps.fetched?.(p.request.url));
  }

  async play(): Promise<void> {
    if (this.mustPlay().request.item.kind !== 'photo') await this.command(() => this.sdk.play());
  }

  async pause(): Promise<void> {
    if (this.mustPlay().request.item.kind !== 'photo') await this.command(() => this.sdk.pause());
  }

  async seek(positionMs: number): Promise<void> {
    const p = this.mustPlay();
    if (!this.caps.seek) throw new TargetError('refused', 'a photo has no position');
    const ms = Math.round(Math.max(0, p.durationMs ? Math.min(positionMs, p.durationMs - 1_000) : positionMs));
    const mark = { to: ms, until: this.clock.awake() + SEEK_SETTLE_MS };
    p.seek = mark;
    this.set({ positionMs: ms });
    try {
      await this.command(() => this.sdk.seek(ms));
    } catch (e) {
      if (p.seek === mark) p.seek = null;
      throw e;
    }
  }

  async stop(): Promise<void> {
    this.mustBeOpen();
    const p = this.playing;
    this.generation++;
    this.playing = null;
    this.set({ player: 'idle', positionMs: 0, durationMs: undefined, error: undefined });
    if (!p || p.done || this.foreign) return;
    try {
      await this.command(() => this.sdk.stop());
    } catch (e) {
      // Refused = nothing was on any more.
      if (e instanceof TargetError && (e.code === 'timeout' || e.code === 'unreachable')) throw e;
    }
  }

  async setVolume(volume: number): Promise<void> {
    this.mustBeOpen();
    if (!this.caps.volume) throw new TargetError('refused', 'the TV controls its own volume');
    const level = Math.min(1, Math.max(0, volume));
    const before = this.volumeCheck?.before ?? this.state.volume ?? 0;
    this.set({ volume: level });
    const pause = this.volumeSentAt + VOLUME_PACE_MS - this.now();
    if (pause > 0 && pause <= VOLUME_PACE_MS) await sleep(pause);
    this.volumeSentAt = this.now();
    this.volumeCheck = { before, want: level, at: this.clock.awake() };
    await this.command(() => this.sdk.setVolume(level));
  }

  async setMuted(muted: boolean): Promise<void> {
    this.mustBeOpen();
    await this.command(() => this.sdk.setMuted(muted));
    this.volumeCheck = { before: this.state.volume ?? 0, want: this.state.volume ?? 0, at: this.clock.awake() };
    this.set({ muted });
  }

  async setSubtitleStyle(style: SubtitleStyle): Promise<void> {
    const p = this.playing;
    if (!p || p.done || !p.request.caption) return;
    p.style = style;
    // Still loading: the newest style goes out with the tracks.
    if (p.answered) await this.command(() => this.sdk.setTextStyle(toTextStyle(style)));
  }

  async end(): Promise<void> {
    if (this.closed) return this.hub.close(false);
    await this.close('user');
  }

  // ---------------------------------------------------------------- what the TV says

  private observe(s: SdkMediaStatus | null): void {
    if (this.closed) return;
    const p = this.playing;
    const ours = s?.loadId?.startsWith(`${this.tag}-`) ?? false;
    this.foreign = !!s?.hasMedia && s.player !== 'idle' && !ours;
    if (!p) return;
    if (this.foreign) {
      // Until ours has been on, this is what was there before.
      if (p.seen && p.answered && !p.done) void this.close('takenOver');
      return;
    }
    if (!s || !s.hasMedia) return this.observeNothing(p);
    // The item before this one, on its way out.
    if (s.loadId !== p.id) return;
    p.emptyReads = 0;
    if (p.done) return;

    const photo = p.request.item.kind === 'photo';
    if (s.player === 'idle') {
      // Right after LOAD the TV can still say "idle" without any reason.
      if (s.idleReason === 'error') {
        // A failed load is told by the load itself, with the reason.
        if (p.answered) void this.failWithReason(p);
      } else if (s.idleReason === 'finished' && !photo) {
        p.done = true;
        this.set({ player: 'finished', positionMs: p.durationMs ?? this.state.positionMs });
      } else if (s.idleReason === 'cancelled' || s.idleReason === 'finished') this.stopped(p);
      return;
    }
    p.seen = true;
    if (s.durationMs && !photo) p.durationMs = s.durationMs;
    // Paused is where a photo rests; it has nothing to play.
    if (photo) {
      if (s.player !== 'loading' && s.player !== null) p.startedAt ??= this.clock.awake();
      this.set({ player: p.startedAt === null ? 'loading' : 'playing', positionMs: 0, durationMs: undefined });
      return;
    }
    if (s.player === 'playing' || s.player === 'paused') p.startedAt ??= this.clock.awake();
    const waiting = p.startedAt === null ? 'loading' : 'buffering';
    const player = s.player === 'playing' || s.player === 'paused' ? s.player : waiting;
    this.set({ player, positionMs: this.settled(p, s.positionMs), durationMs: p.durationMs });
  }

  /** After a seek the TV repeats the old position for a moment. */
  private settled(p: Playing, reported: number): number {
    const { seek } = p;
    if (!seek) return p.startedAt === null ? Math.max(reported, p.request.startMs) : reported;
    if (Math.abs(reported - seek.to) > 2_500 && this.clock.awake() < seek.until) return seek.to;
    p.seek = null;
    return reported;
  }

  /** No media at all: stopped with the TV's remote or from another phone. Once can be the gap between two items. */
  private observeNothing(p: Playing): void {
    if (p.done || !p.seen || !p.answered) return;
    if (++p.emptyReads >= 2) this.stopped(p);
  }

  private stopped(p: Playing): void {
    if (!p.seen) return;
    p.done = true;
    this.set({ player: 'idle' });
  }

  private async failWithReason(p: Playing): Promise<void> {
    if (!p.error) await sleep(REASON_WAIT_MS);
    if (this.playing === p && !p.done && !this.closed) this.fail(p, this.whyFailed(p));
  }

  private fail(p: Playing, error: TargetErrorCode): void {
    p.done = true;
    this.set({ player: 'failed', error });
  }

  // ---------------------------------------------------------------- once a second

  private schedule(ms: number): void {
    if (this.closed) return;
    clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => void this.poll(), ms);
  }

  private async poll(): Promise<void> {
    const started = this.now();
    if (!this.suspended && !this.gone && this.wifiUp) await this.ask();
    if (this.closed) return;
    if (this.silentSince !== null) {
      // Asked just now, so a phone that slept does not lose the TV for the time it slept.
      if (this.clock.awake() - this.silentSince >= LOST_MS) return void this.close('lost');
      if (this.gone && this.wifiUp) void this.rejoin();
    }
    const p = this.playing;
    if (p && !p.done && p.startedAt === null && this.silentSince === null && this.clock.awake() - p.acceptedAt >= LOAD_TIMEOUT_MS) {
      this.fail(p, 'timeout');
      void this.sdk.stop().catch(() => {}); // or it may start by itself minutes later
    }
    const { player } = this.state;
    const busy = this.silentSince !== null || player === 'loading' || player === 'playing' || player === 'buffering';
    this.schedule(Math.max(200, (busy ? 1_000 : 2_000) - (this.now() - started)));
  }

  private async ask(): Promise<void> {
    try {
      const status = await this.sdk.refresh();
      if (this.closed || this.suspended) return;
      this.onAlive();
      this.observe(status);
    } catch (e) {
      if (isSilence(e)) return this.onSilence();
    }
    await this.readVolume();
  }

  private async readVolume(): Promise<void> {
    if (this.closed) return;
    const check = this.volumeCheck;
    if (check && this.clock.awake() - check.at < VOLUME_SETTLE_MS) return;
    const v = await this.sdk.volume().catch(() => null);
    if (!v || this.closed || this.volumeCheck !== check) return;
    this.volumeCheck = null;
    if (check && Math.abs(check.want - check.before) > 0.02) {
      // Twice without any effect: a TV whose sound is fixed, or comes from a soundbar.
      if (Math.abs(v.level - check.before) < 0.005) {
        if (++this.volumeIgnored >= 2) this.caps = { ...this.caps, volume: false };
      } else this.volumeIgnored = 0;
    }
    if (v.level !== this.state.volume || v.muted !== this.state.muted || !this.caps.volume) this.set({ volume: v.level, muted: v.muted });
  }

  // ---------------------------------------------------------------- connection

  /** SDK session events, sent here by the hub for as long as this session owns the SDK. */
  onSdk(e: SdkSessionEvent): void {
    if (this.closed || this.rejoining) return;
    switch (e.type) {
      case 'suspended':
        this.suspended = true;
        return this.onSilence();
      case 'resumed':
      case 'started':
        this.suspended = this.gone = false;
        return this.schedule(0); // connected again once the TV answers
      case 'ended':
        // Gone without a reason = another app took the TV, or somebody stopped it there.
        if (this.silentSince === null && (e.error === undefined || !isSilence(e.error))) return void this.close('takenOver');
        this.gone = true;
        return this.onSilence();
    }
  }

  private onSilence(): void {
    if (this.closed || this.silentSince !== null) return;
    this.silentSince = this.clock.awake();
    this.set({ connection: 'reconnecting' });
    this.schedule(1_000);
  }

  private onAlive(): void {
    if (this.closed || this.silentSince === null || this.suspended || this.gone || !this.wifiUp) return;
    this.silentSince = null;
    if (this.playing) this.playing.emptyReads = 0;
    this.set({ connection: 'connected' });
  }

  /** The SDK gave up before we did. The player on the TV is usually still there: join it again. */
  private async rejoin(): Promise<void> {
    if (this.rejoining) return;
    this.rejoining = true;
    const left = LOST_MS - (this.clock.awake() - (this.silentSince ?? 0));
    const stop = new AbortController();
    const end = () => stop.abort();
    const timer = setTimeout(end, Math.max(0, left));
    this.ended.signal.addEventListener('abort', end);
    try {
      await this.hub.open(this.device.id, (e) => this.onSdk(e), stop.signal);
      this.gone = this.suspended = false;
      this.schedule(0);
    } catch {
      await sleep(1_000);
    } finally {
      clearTimeout(timer);
      this.ended.signal.removeEventListener('abort', end);
      this.rejoining = false;
    }
  }

  private onWifi(w: WifiState): void {
    if (this.closed) return;
    this.wifiUp = w.connected;
    if (!w.connected) return this.onSilence();
    this.networkId ??= w.networkId;
    // Connected, but which network is not known yet: the answer follows in another event.
    if (w.networkId !== undefined && w.networkId !== this.networkId) return void this.close('networkChanged');
    if (this.silentSince !== null) this.schedule(0);
  }

  private get closed(): boolean {
    return this.ended.signal.aborted;
  }

  private close(reason: EndReason): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.generation++;
    clearTimeout(this.pollTimer);
    this.clock.stop();
    this.off.forEach((f) => f());
    this.set({ connection: 'ended', endReason: reason, player: 'idle' });
    this.ended.abort();
    // The player on the TV is closed with the session, unless somebody else is using it by now.
    return this.hub.close(reason !== 'takenOver' && !this.foreign);
  }

  // ---------------------------------------------------------------- plumbing

  private async command(job: () => Promise<void>): Promise<void> {
    if (this.silentSince !== null) throw new TargetError('unreachable', 'reconnecting');
    try {
      await job();
    } catch (e) {
      if (isReplaced(e)) return; // a newer command of the same kind
      if (isSilence(e)) this.schedule(0);
      throw toTargetError(e);
    }
  }

  private mustBeOpen(): void {
    if (this.closed) throw new TargetError('unreachable', 'the session has ended');
  }

  private mustPlay(): Playing {
    this.mustBeOpen();
    if (!this.playing || this.playing.done) throw new TargetError('refused', 'nothing is loaded');
    return this.playing;
  }

  private set(patch: Partial<TargetState>): void {
    if (this.closed) return;
    this.state = { ...this.state, ...patch, at: patch.positionMs === undefined ? this.state.at : this.now() };
    for (const fn of [...this.listeners]) fn(this.state);
  }
}
