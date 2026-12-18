import type { UpnpDevice } from '@/net/upnp/device';
import { urlParts } from '@/net/upnp/url';
import type { LanNetwork, WifiState } from '@/net/types';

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
import { AwakeClock } from './awakeClock';
import { buildDidl } from './didl';
import { isFault, isLate, isSilence, toTargetError } from './errors';
import type { Renderer, RendererInfo, SeekUnit, TransportState } from './renderer';
import { clearTimeout, setTimeout, type TimerHandle } from '@/platform/timers';

export interface SessionDeps {
  net: Pick<LanNetwork, 'onWifiChange'>;
  wifi: WifiState;
  /** Looks for the same TV again: after a restart it often answers on another port. */
  relocate(signal: AbortSignal): Promise<UpnpDevice | null>;
  createRenderer(device: UpnpDevice): Renderer;
  /** Wall clock, `Date.now` unless a test says otherwise. */
  now?: () => number;
}

/** This much of the film played after a silence: the TV reads the file again. */
const GAP_OVER_MS = 15_000;
/** The TV took the file but never started it. */
const LOAD_TIMEOUT_MS = 30_000;
/** How long a seek may be refused with "not now" before it counts as "never". */
const SEEK_PATIENCE_MS = 6_000;
/** After a seek the TV reports the old position for a moment: show the target meanwhile. */
const SEEK_SETTLE_MS = 5_000;
/** Kodi says OK to a seek while it is still opening the file, and forgets it: look, and ask again. */
const START_SETTLE_MS = 2_500;
const START_TRIES = 3;
/** Positions are whole seconds read once a second, so the last one seen is up to this much before the end. */
const END_MARGIN_MS = 2_500;
/** Polls come once a second, and so do the steps of most TVs: the same place twice means nothing. */
const STUCK_POLLS = 5;
/** Kodi waits up to twice 30 s for a sender that is gone. */
const HANG_MS = 70_000;
const PHOTO_SETTLE_MS = 5_000;

/** The item on the TV and what has been observed about it. */
interface Playing {
  request: LoadRequest;
  /** Times here are awake time (AwakeClock), except `position.at`: the film goes on while the app sleeps. */
  acceptedAt: number;
  /** PLAYING was seen. Says nothing about a picture: see `moved`. */
  startedAt: number | null;
  moved: boolean;
  /** The TV knows the length or has moved: only now is a seek more than a wish. */
  opened: boolean;
  startTries: number;
  /** The TV named our URL at least once; only then does another URL mean another app (Kodi keeps an old one). */
  sawOurs: boolean;
  durationMs?: number;
  position: { ms: number; at: number; running: boolean };
  /** Waiting for the TV to accept it: start position, or a seek refused while paused. */
  pendingSeek: { ms: number; since: number } | null;
  settling: { from: number; to: number; since: number; until: number; start: boolean } | null;
  /** Play or Pause was answered OK; asked once more if the TV is still doing the opposite (Kodi, when it is busy). */
  asked: { what: 'play' | 'pause'; at: number } | null;
  stoppedPolls: number;
  errorPolls: number;
  /**
   * Where the film was when the TV answered again after a silence; null = no silence lately. A stop found soon after is the
   * gap's doing, not the user's: the TV plays on from its buffer, or hangs, and gives up only some seconds later.
   */
  gap: number | null;
  /** Position 0, this many times in a row. */
  zeroPolls: number;
  /** "Playing" at exactly the same place, this many times in a row: the TV hangs, usually on a file whose sender is gone. */
  stuckPolls: number;
  lastReported: number | undefined;
  /** The TV was seen near the place asked for. Until then its position may still be that of the file before. */
  arrived: boolean;
  /** Loaded a second time because the TV hung; once is enough. */
  again: boolean;
  photoStopped: boolean;
  done: boolean;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One DLNA TV (product.md §3.1, 3.7). There are no events from the TV: everything is read once a second, one request at
 * a time, and the position given out is the one the TV reports, never a guess, so the player can notice a black screen
 * (E-09) even when the TV insists it is PLAYING.
 */
export class DlnaSession implements TargetSession {
  private state: TargetState;
  private caps: TargetCapabilities;
  private readonly listeners = new Set<(s: TargetState) => void>();
  private playing: Playing | null = null;
  /** Grows with every load / stop: work started for an older item gives up. */
  private generation = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private pollTimer: TimerHandle | undefined;
  private lostTimer: TimerHandle | undefined;
  private silentSince: number | null = null;
  /** Wall clock of the last question to the TV, and of the last time the app woke up. */
  private lastAttemptAt: number;
  private wokeAt: number;
  /** Wall clock of the last answer from the TV. */
  private heardAt: number;
  /**
   * Android stopped the app's JS (background) or the phone slept for longer than `LOST_MS` since the TV last answered: the
   * TV may have been off meanwhile and back on. What was on it then is checked before anything is sent (`checkAfterGap`).
   */
  private unattended: { playing: Playing | null } | null = null;
  private readonly now: () => number;
  private readonly clock: AwakeClock;
  private searchedAt = 0;
  private readonly ended = new AbortController();
  private networkId: string | undefined;
  /** The TV has not obeyed Stop yet. */
  private stopDue = false;
  private readonly offWifi: () => void;
  private polls = 0;
  private wantVolume: number | null = null;
  private volumeCheck: { before?: number; want: number } | null = null;
  private volumeIgnored = 0;
  private canMute: boolean;
  /** Set while muted by volume 0. */
  private volumeBeforeMute: number | null = null;
  private seekTicket = 0;
  private seekUnits: SeekUnit[];

  constructor(
    readonly device: TargetDevice,
    private renderer: Renderer,
    private readonly info: RendererInfo,
    private readonly deps: SessionDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.lastAttemptAt = this.wokeAt = this.heardAt = this.now();
    this.clock = new AwakeClock(this.now, () => {
      this.wokeAt = this.now();
      if (this.wokeAt - this.heardAt > LOST_MS) this.unattended = { playing: this.playing };
    });
    const takes = (type: string) =>
      info.sink.length === 0 || info.sink.some((p) => p.mime === '*' || p.mime.startsWith(`${type}/`) || p.mime.startsWith('*/'));
    this.seekUnits = info.seekUnits;
    this.canMute = info.canMute;
    this.caps = {
      photo: takes('image'),
      video: takes('video'),
      audio: takes('audio'),
      seek: info.seekUnits.length > 0,
      volume: info.volume !== null,
      subtitles: 'plain',
      rotateVideo: false,
    };
    this.state = { connection: 'connected', player: 'idle', positionMs: 0, at: this.now() };
    this.networkId = deps.wifi.networkId;
    this.offWifi = deps.net.onWifiChange((w) => this.onWifi(w));
    this.schedule(0);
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

  /** A load replaced by a newer one resolves without doing anything: only the last one matters. */
  async load(request: LoadRequest): Promise<void> {
    this.mustBeOpen();
    const generation = ++this.generation;
    this.stopDue = false; // the new film replaces the old one
    const now = this.clock.awake();
    const before = this.playing;
    // Kodi shows a photo on top of a song and lets the song play on.
    const stopFirst = !!before && !before.done && before.request.item.kind !== request.item.kind;
    this.playing = {
      request,
      acceptedAt: now,
      startedAt: null,
      moved: false,
      opened: false,
      startTries: 0,
      sawOurs: false,
      durationMs: request.durationMs,
      position: { ms: request.startMs, at: this.now(), running: false },
      pendingSeek: request.startMs > 0 && request.item.kind !== 'photo' ? { ms: request.startMs, since: now } : null,
      settling: null,
      asked: null,
      stoppedPolls: 0,
      errorPolls: 0,
      gap: null,
      zeroPolls: 0,
      stuckPolls: 0,
      lastReported: undefined,
      arrived: false,
      again: false,
      photoStopped: false,
      done: false,
    };
    this.caps = { ...this.caps, seek: request.item.kind !== 'photo' && this.seekUnits.length > 0 };
    this.set({ player: 'loading', positionMs: request.startMs, durationMs: request.durationMs, error: undefined });
    try {
      await this.run(() => this.sendLoad(request, generation, stopFirst));
    } catch (e) {
      if (this.closed) throw new TargetError('unreachable', 'the session has ended');
      if (generation !== this.generation) return;
      if (isSilence(e)) this.onSilence(this.clock.awake(), isLate(e));
      const error = toTargetError(e);
      this.fail(error.code);
      throw error;
    }
    this.schedule(300);
  }

  async play(): Promise<void> {
    const p = this.mustPlay();
    if (p.request.item.kind === 'photo') return;
    await this.command(() => this.renderer.play());
    if (this.playing !== p || p.done) return;
    p.position = { ...p.position, at: this.now(), running: true };
    p.asked = { what: 'play', at: this.clock.awake() };
    this.set({ player: p.startedAt === null || p.pendingSeek ? 'loading' : 'playing' });
    if (p.pendingSeek) p.pendingSeek.since = this.clock.awake();
    this.schedule(300);
  }

  async pause(): Promise<void> {
    const p = this.mustPlay();
    if (p.request.item.kind === 'photo') return;
    await this.command(async () => {
      try {
        await this.renderer.pause();
      } catch (e) {
        if (!isFault(e) || (await this.renderer.transport()).state !== 'PAUSED_PLAYBACK') throw e;
      }
    });
    if (this.playing !== p || p.done) return;
    p.position = { ...p.position, running: false };
    p.asked = { what: 'pause', at: this.clock.awake() };
    this.set({ player: 'paused' });
    this.schedule(300);
  }

  /** Quick successive seeks: only the last one reaches the TV. */
  async seek(positionMs: number): Promise<void> {
    const p = this.mustPlay();
    if (!this.caps.seek) throw new TargetError('refused', 'this TV does not seek');
    const ms = Math.max(0, p.durationMs ? Math.min(positionMs, p.durationMs - 1000) : positionMs);
    const ticket = ++this.seekTicket;
    const stale = () => this.seekTicket !== ticket || this.playing !== p || p.done;
    await this.command(async () => {
      const giveUpAt = this.clock.awake() + SEEK_PATIENCE_MS;
      let tv: TransportState | null = null;
      while (!stale()) {
        const late = this.clock.awake() >= giveUpAt;
        const last = late && tv === 'PLAYING';
        if (await this.trySeek(p, ms, last)) return;
        if (last) throw new TargetError('refused', 'the TV does not seek in this file');
        // Kodi answers 501 while paused: do it as soon as it plays again.
        if (late || this.state.player === 'paused') {
          p.pendingSeek = { ms, since: this.clock.awake() };
          this.set({ positionMs: ms });
          return;
        }
        tv = (await this.renderer.transport()).state;
        await this.askAgain(p, tv);
        await sleep(400);
      }
    });
    this.schedule(300);
  }

  /**
   * Over for the user at once. A TV still waiting for a lost download can take a minute to obey (Kodi), while it answers
   * everything else: no reason for an error or "Reconnecting". The polls see whether it is there, and ask again.
   */
  async stop(): Promise<void> {
    this.mustBeOpen();
    const generation = ++this.generation;
    this.playing = null;
    this.set({ player: 'idle', positionMs: 0, durationMs: undefined, error: undefined });
    const late = await this.run(() => this.sendStop());
    if (generation !== this.generation || this.closed) return;
    this.stopDue = late;
    if (late) this.schedule(0);
  }

  /** true = no answer in time. */
  private async sendStop(): Promise<boolean> {
    if (this.closed) return false;
    this.lastAttemptAt = this.now();
    try {
      await this.renderer.stop();
    } catch (e) {
      if (isSilence(e)) return true;
      if (!isFault(e)) throw toTargetError(e); // a fault, "not possible now" = it is stopped already
    }
    this.onAlive();
    return false;
  }

  /** Dragging a slider: values that pile up are skipped, the last one is sent. */
  async setVolume(volume: number): Promise<void> {
    this.mustBeOpen();
    const range = this.info.volume;
    if (!range || !this.caps.volume) throw new TargetError('refused', 'the TV controls its own volume');
    const v = Math.min(1, Math.max(0, volume));
    if (v > 0 && this.volumeBeforeMute !== null) {
      this.volumeBeforeMute = null;
      this.set({ muted: false });
    }
    this.wantVolume = v;
    const before = this.state.volume;
    this.set({ volume: v });
    await this.command(async () => {
      if (this.wantVolume === null) return;
      const raw = Math.round(range.min + this.wantVolume * (range.max - range.min));
      this.wantVolume = null;
      try {
        await this.renderer.setVolume(raw);
        this.volumeCheck = { before: before === undefined ? undefined : Math.round(range.min + before * (range.max - range.min)), want: raw };
      } catch (e) {
        if (isFault(e, 401, 501, 602)) this.setCaps({ volume: false });
        throw e;
      }
    });
  }

  /** Kodi says OK to SetMute and does nothing: such TVs are muted by volume 0, and get their volume back afterwards. */
  async setMuted(muted: boolean): Promise<void> {
    this.mustBeOpen();
    let done = false;
    if (this.canMute) {
      await this.command(async () => {
        await this.renderer.setMuted(muted);
        for (let i = 0; i < 2 && !done; i++) {
          await sleep(150);
          const now = await this.renderer.muted();
          done = now === undefined || now === muted;
        }
      });
      this.canMute = done;
    }
    if (!done) {
      if (!this.caps.volume) throw new TargetError('refused', 'the TV cannot be muted from here');
      const before = this.volumeBeforeMute;
      if (muted && before === null) {
        this.volumeBeforeMute = this.state.volume ?? 0.2;
        await this.setVolume(0);
      } else if (!muted && before !== null) {
        this.volumeBeforeMute = null;
        await this.setVolume(before);
      }
    }
    this.set({ muted });
  }

  async end(): Promise<void> {
    if (this.closed) return;
    const busy = this.playing !== null && !this.playing.done;
    this.close('user');
    // Not through the queue: "Stop casting" has 2 seconds to be done (§3.8), a silent TV must not hold it.
    if (busy) await this.renderer.stop(1500).catch(() => {});
  }

  // ---------------------------------------------------------------- loading

  private async sendLoad(request: LoadRequest, generation: number, stopFirst: boolean): Promise<void> {
    const stale = () => generation !== this.generation || this.closed;
    if (stale()) return;
    // What TVs object to, one by one: a file still playing, subtitle elements, any metadata.
    const attempts = [
      { didl: buildDidl(request, this.info.sink), stopFirst, caption: true },
      { didl: buildDidl(request, this.info.sink), stopFirst: true, caption: true },
      ...(request.caption ? [{ didl: buildDidl(request, this.info.sink, 'noCaption'), stopFirst: false, caption: false }] : []),
      { didl: '', stopFirst: false, caption: false },
    ];
    for (let i = 0; ; i++) {
      const a = attempts[i];
      if (a.stopFirst) {
        await this.renderer.stop().catch(() => {});
        await sleep(300);
        if (stale()) return;
      }
      try {
        await this.renderer.setUri(request.url, a.didl, this.ended.signal);
        if (request.caption && !a.caption) this.setCaps({ subtitles: 'none' });
        break;
      } catch (e) {
        const about = toTargetError(e).code;
        // The file itself, or the user pressing "Deny" on the TV (HTTP 4xx without a UPnP number): asking again is no use.
        const final = !isFault(e) || about === 'unsupported' || about === 'fetchFailed' || isFault(e, 0);
        if (final || i === attempts.length - 1) throw e;
      }
      if (stale()) return;
    }
    await this.sendPlay(stale);
    if (this.playing?.request === request) this.playing.acceptedAt = this.clock.awake();
  }

  /** Play right after SetAVTransportURI is often refused while the TV opens the file, or useless: it started already. */
  private async sendPlay(stale: () => boolean): Promise<void> {
    const giveUpAt = this.clock.awake() + 5_000;
    while (!stale()) {
      try {
        await this.renderer.play(this.ended.signal);
        return;
      } catch (e) {
        if (stale()) return;
        const { state } = await this.renderer.transport();
        if (state === 'PLAYING' || state === 'TRANSITIONING') return;
        if (!isFault(e, 701, 501, 715) || this.clock.awake() >= giveUpAt) throw e;
        await sleep(500);
      }
    }
  }

  /** true = done. false = "not now"; with `last` every unit is tried before saying no for good. */
  private async trySeek(p: Playing, ms: number, last: boolean): Promise<boolean> {
    for (const unit of this.seekUnits) {
      try {
        await this.renderer.seek(unit, ms, this.ended.signal);
        if (this.seekUnits[0] !== unit) this.seekUnits = [unit, ...this.seekUnits.filter((u) => u !== unit)];
        const now = this.clock.awake();
        const start = p.pendingSeek !== null;
        if (!start) p.arrived = true; // the user chose this place
        p.settling = { from: p.position.ms, to: ms, since: now, until: now + (start ? START_SETTLE_MS : SEEK_SETTLE_MS), start };
        p.position = { ...p.position, ms, at: this.now() };
        p.pendingSeek = null;
        this.set({ positionMs: ms });
        return true;
      } catch (e) {
        if (!isFault(e) || isFault(e, 711)) throw e;
        if (isFault(e, 501, 701) && !last) return false;
      }
    }
    this.setCaps({ seek: false });
    if (last) return false;
    throw new TargetError('refused', 'the TV does not seek');
  }

  // ---------------------------------------------------------------- polling

  private schedule(ms: number): void {
    if (this.closed) return;
    clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => void this.poll(), ms);
  }

  private interval(): number {
    if (this.silentSince !== null || this.stopDue) return 2_000;
    switch (this.state.player) {
      case 'loading':
      case 'playing':
      case 'buffering':
        return 1_000;
      case 'paused':
        return 2_000;
      default:
        return 5_000;
    }
  }

  private async poll(): Promise<void> {
    const started = this.now();
    // A command is on its way: it says as much about the connection as a poll would.
    if (this.queued === 0) await this.run(() => this.readTv()).catch(() => {});
    this.schedule(Math.max(200, this.interval() - (this.now() - started)));
  }

  private async readTv(): Promise<void> {
    const started = this.clock.awake();
    this.lastAttemptAt = this.now();
    const generation = this.generation;
    const p = this.playing;
    try {
      const t = await this.renderer.transport();
      const active = p && !p.done && t.state !== 'STOPPED' && t.state !== 'NO_MEDIA_PRESENT';
      const where = active ? await this.renderer.position().catch(ignoreFaults) : undefined;
      if (this.polls++ % 5 === 0 || this.volumeCheck) await this.readVolume();
      if (this.closed) return;
      this.onAlive();
      if (this.stopDue && !this.playing) this.stopDue = t.state !== 'STOPPED' && t.state !== 'NO_MEDIA_PRESENT' && (await this.sendStop());
      if (p && !p.done && generation === this.generation) {
        if (await this.askAgain(p, t.state)) return;
        this.observe(p, t.state, t.error, where);
        if (p.pendingSeek && t.state === 'PLAYING' && !p.done && !this.closed) await this.seekWhenPossible(p);
      }
    } catch (e) {
      if (isSilence(e)) this.onSilence(started, isLate(e));
      else if (isFault(e)) this.onAlive(); // it answers, even if only to complain
    }
  }

  private async askAgain(p: Playing, tv: TransportState | null): Promise<boolean> {
    if (!p.asked || tv === 'TRANSITIONING') return false;
    const ignored = tv === (p.asked.what === 'play' ? 'PAUSED_PLAYBACK' : 'PLAYING');
    if (ignored && this.clock.awake() - p.asked.at < 700) return true; // too early to tell: keep showing what was asked
    const { what } = p.asked;
    p.asked = null;
    if (!ignored) return false;
    try {
      await (what === 'play' ? this.renderer.play() : this.renderer.pause());
    } catch (e) {
      if (!isFault(e)) throw e;
    }
    return true;
  }

  private async readVolume(): Promise<void> {
    const range = this.info.volume;
    if (!range || !this.caps.volume) return;
    const check = this.volumeCheck;
    let raw: number | undefined;
    try {
      raw = await this.renderer.volume();
      if (this.canMute) {
        const muted = await this.renderer.muted();
        if (muted !== undefined && muted !== this.state.muted) this.set({ muted });
      }
    } catch (e) {
      if (!isFault(e)) throw e;
    }
    if (raw === undefined || this.wantVolume !== null) return;
    if (check && check === this.volumeCheck) {
      this.volumeCheck = null;
      if (raw === check.want) this.volumeIgnored = 0;
      // Twice "OK" without any effect: the sound comes from a soundbar or receiver.
      else if (raw === check.before && ++this.volumeIgnored >= 2) this.setCaps({ volume: false });
    }
    const volume = Math.min(1, Math.max(0, (raw - range.min) / (range.max - range.min)));
    if (volume !== this.state.volume) this.set({ volume });
    if (volume > 0 && this.volumeBeforeMute !== null) {
      this.volumeBeforeMute = null; // turned up with the TV's own remote
      this.set({ muted: false });
    }
  }

  /** Start position, or a seek put off while paused: one try per poll. */
  private async seekWhenPossible(p: Playing): Promise<void> {
    const wait = p.pendingSeek;
    if (!wait) return;
    const last = this.clock.awake() - Math.max(wait.since, p.startedAt ?? 0) >= SEEK_PATIENCE_MS;
    if (!p.opened && !last) return;
    let ok = false;
    try {
      ok = await this.trySeek(p, wait.ms, last);
      if (!ok && !last) return;
    } catch (e) {
      if (isSilence(e)) throw e;
    }
    p.pendingSeek = null;
    this.set({ player: 'playing', ...(ok ? {} : { positionMs: p.position.ms }) });
  }

  private observe(
    p: Playing,
    tv: TransportState | null,
    error: boolean,
    where: { positionMs?: number; durationMs?: number; uri: string } | undefined,
  ): void {
    const now = this.now();
    const awake = this.clock.awake();
    const photo = p.request.item.kind === 'photo';
    if (where?.uri) {
      const theirs = urlParts(where.uri);
      const ours = urlParts(p.request.url);
      if (where.uri === p.request.url || (theirs && ours && theirs.host === ours.host && theirs.port === ours.port)) p.sawOurs = true;
      else if (p.sawOurs && theirs) return this.close('takenOver');
    }
    if (where?.durationMs && !photo) p.durationMs = where.durationMs;
    if (where?.durationMs || where?.positionMs) p.opened = true;
    p.errorPolls = error ? p.errorPolls + 1 : 0;

    if (tv === 'STOPPED' || tv === 'NO_MEDIA_PRESENT') return this.observeStop(p, now, awake);
    p.stoppedPolls = 0;
    if (tv === 'PLAYING' || (tv === 'PAUSED_PLAYBACK' && p.startedAt !== null)) {
      p.startedAt ??= awake;
      const running = tv === 'PLAYING';
      this.track(p, photo ? undefined : where?.positionMs, running, now, awake);
      if (p.gap !== null && (photo || Math.abs(p.position.ms - p.gap) >= GAP_OVER_MS)) p.gap = null;
      const player = p.pendingSeek && running ? 'loading' : running ? 'playing' : 'paused';
      const positionMs = p.pendingSeek ? p.pendingSeek.ms : p.position.ms;
      this.set({ player, positionMs, at: now, durationMs: photo ? undefined : p.durationMs });
      return;
    }
    if (p.startedAt !== null) {
      if (tv === 'TRANSITIONING') this.set({ player: 'buffering' });
      return;
    }
    if (p.errorPolls >= 2) return this.fail('unknown');
    if (awake - p.acceptedAt >= LOAD_TIMEOUT_MS) {
      this.fail('timeout');
      void this.renderer.stop().catch(() => {}); // or it may start by itself minutes later
    }
  }

  /** Takes the TV's position as it is, except right after a seek. */
  private track(p: Playing, reported: number | undefined, running: boolean, now: number, awake: number): void {
    // No position at all (some TVs never give one): our clock, the only thing left.
    const ms = reported ?? p.position.ms + (p.position.running && running ? now - p.position.at : 0);
    const s = p.settling;
    if (p.request.item.kind === 'photo') return;
    p.stuckPolls = running && reported && reported === p.lastReported ? p.stuckPolls + 1 : 0;
    if (reported !== undefined && p.lastReported !== undefined && reported !== p.lastReported) {
      const ahead = reported - p.request.startMs;
      if (ahead >= -5_000 && ahead <= 5_000 + (awake - (p.startedAt ?? awake))) p.arrived = true;
    }
    p.lastReported = reported;
    // "Playing, at 0" once, in the middle: it is just ending, and the film would look cut off at 0. Twice is the truth.
    p.zeroPolls = reported === 0 ? p.zeroPolls + 1 : 0;
    if (reported === 0 && p.moved && !s && p.zeroPolls < 2) return;
    if (s && reported !== undefined) {
      const near = Math.abs(reported - s.to) <= 3_000 + (awake - s.since);
      if (!near && awake < s.until) return;
      p.settling = null;
      if (!near && s.start && running && ++p.startTries < START_TRIES) {
        p.pendingSeek = { ms: s.to, since: awake };
        return;
      }
      // "OK", and then it went on from where it was.
      if (!near && !s.start && running && Math.abs(s.to - s.from) > 20_000 && Math.abs(reported - s.from) < Math.abs(reported - s.to) / 2) this.setCaps({ seek: false });
    }
    if (ms > 0 && reported !== undefined) p.moved = true;
    p.position = { ms, at: now, running };
  }

  /** The TV stopped by itself. Why? The end, a file it cannot play, a connection gap, or somebody with the remote. */
  private observeStop(p: Playing, now: number, awake: number): void {
    p.stoppedPolls++;
    const photo = p.request.item.kind === 'photo';
    if (p.startedAt === null) {
      // Kodi draws photos outside its player, which stays STOPPED. Whether it fetched the file, the server knows (E-09).
      if (photo && p.errorPolls === 0 && p.stoppedPolls >= 2) {
        p.startedAt = awake;
        p.photoStopped = true;
        this.set({ player: 'playing', positionMs: 0 });
        return;
      }
      // Right after Play, STOPPED can still be the state from before.
      const gone = p.stoppedPolls >= 3 && awake - p.acceptedAt >= 2_500;
      if (p.errorPolls >= 2 || gone) this.fail('unknown');
      return;
    }
    if (photo) {
      // Some TVs count a photo as finished as soon as it is drawn; it stays on screen.
      if (p.gap !== null) return this.reload(p);
      if (p.photoStopped || awake - p.startedAt < PHOTO_SETTLE_MS) p.photoStopped = true;
      else if (p.stoppedPolls >= 2) this.close('takenOver');
      return;
    }
    const at = p.position.ms + (p.position.running ? now - p.position.at : 0);
    if (p.durationMs === undefined ? p.moved : at >= p.durationMs - END_MARGIN_MS) {
      p.done = true;
      this.set({ player: 'finished', positionMs: p.durationMs ?? p.position.ms });
      return;
    }
    if (p.gap !== null) return this.reload(p);
    // "Playing" for a while, always at 0: the TV was still busy with the file before, and dropped this one.
    const neverRan = !p.moved && p.lastReported === 0 && awake - p.startedAt >= 10_000 && awake - p.acceptedAt < HANG_MS;
    if ((p.stuckPolls >= STUCK_POLLS || neverRan) && !p.again) {
      this.reload(p);
      if (this.playing) this.playing.again = true;
      return;
    }
    if (p.errorPolls >= 2 || neverRan || (!p.moved && awake - p.startedAt < 10_000)) return this.fail('unknown');
    // Seen once, it can be a hiccup while the TV jumps or buffers.
    if (p.stoppedPolls >= 2) this.close('takenOver');
  }

  /** §3.7: back in time → go on at the same place. */
  private reload(p: Playing): void {
    const startMs = p.request.item.kind === 'photo' ? 0 : (p.pendingSeek?.ms ?? (p.arrived ? p.position.ms : p.request.startMs));
    void this.load({ ...p.request, startMs, durationMs: p.durationMs }).catch(() => {}); // load() reports it in the state
  }

  private fail(error: TargetErrorCode): void {
    if (this.playing) this.playing.done = true;
    this.set({ player: 'failed', error });
  }

  // ---------------------------------------------------------------- connection

  /**
   * `late` = the answer did not come in time, which Wi-Fi does now and then: one such question alone is not shown, the
   * next one follows at once. The time until `lost` counts from the first all the same.
   */
  private onSilence(since: number, late = false): void {
    if (this.closed) return;
    const first = this.silentSince === null;
    if (first) {
      this.silentSince = since;
      this.armLostTimer();
    }
    if (this.state.connection !== 'reconnecting') {
      if (!first || !late) this.set({ connection: 'reconnecting' });
      return;
    }
    // The address may be dead for good: ask the network where the TV is now.
    if (this.now() - this.searchedAt >= 10_000) {
      this.searchedAt = this.now();
      void this.lookAgain();
    }
  }

  private async lookAgain(): Promise<void> {
    const found = await this.deps.relocate(this.ended.signal).catch(() => null);
    if (!found || this.closed || this.silentSince === null) return;
    this.renderer = this.deps.createRenderer(found);
    this.schedule(0);
  }

  private armLostTimer(): void {
    clearTimeout(this.lostTimer);
    const left = (this.silentSince ?? 0) + LOST_MS - this.clock.awake();
    this.lostTimer = setTimeout(() => void this.onLostTimer(), Math.max(0, left));
  }

  /** Only time spent awake counts as silence, and after a sleep the TV is asked once before giving up. */
  private async onLostTimer(): Promise<void> {
    if (this.silentSince === null || this.closed) return;
    if (this.clock.awake() - this.silentSince < LOST_MS) return this.armLostTimer();
    if (this.lastAttemptAt < this.wokeAt) await this.run(() => this.readTv()).catch(() => {});
    if (this.silentSince !== null) this.close('lost');
  }

  private onAlive(): void {
    this.heardAt = this.now();
    if (this.silentSince === null || this.closed) return;
    this.silentSince = null;
    clearTimeout(this.lostTimer);
    if (this.state.connection !== 'reconnecting') return;
    if (this.playing) this.playing.gap = this.playing.position.ms;
    this.set({ connection: 'connected' });
  }

  private onWifi(w: WifiState): void {
    if (this.closed) return;
    if (!w.connected) return this.onSilence(this.clock.awake());
    // No id yet = the phone is still settling on this Wi-Fi, not another network.
    this.networkId ??= w.networkId;
    if (w.networkId !== undefined && w.networkId !== this.networkId) return this.close('networkChanged');
    if (this.silentSince !== null) this.schedule(0);
  }

  private get closed(): boolean {
    return this.ended.signal.aborted;
  }

  private close(reason: EndReason): void {
    if (this.closed) return;
    this.generation++;
    clearTimeout(this.pollTimer);
    clearTimeout(this.lostTimer);
    this.clock.stop();
    this.offWifi();
    this.set({ connection: 'ended', endReason: reason, player: 'idle' });
    this.ended.abort();
  }

  // ---------------------------------------------------------------- plumbing

  /** One request at a time: cheap TVs drop or mix up commands that overlap. */
  private run<T>(job: () => Promise<T>): Promise<T> {
    this.clock.awake(); // a gap is noticed before anything goes out
    this.queued++;
    const result = this.queue
      .then(() => this.checkAfterGap())
      .then(job)
      .finally(() => this.queued--);
    this.queue = result.catch(() => {});
    return result;
  }

  /**
   * The first thing sent after a gap (see `unattended`): does the TV still have our item? A TV that was turned off and on
   * meanwhile has nothing, or something else: the session ends as lost (E-04) and the job is not sent. Nothing goes to a
   * TV the person has not chosen again (A13 + Kodi 18/12: the photo of before came back by itself).
   */
  private async checkAfterGap(): Promise<void> {
    const gap = this.unattended;
    if (!gap || this.closed) return;
    this.unattended = null;
    const p = gap.playing && !gap.playing.done ? gap.playing : null;
    this.lastAttemptAt = this.now();
    try {
      const t = await this.renderer.transport();
      const where = p ? await this.renderer.position().catch(ignoreFaults) : undefined;
      this.onAlive();
      if (!p) return;
      const stopped = t.state === 'STOPPED' || t.state === 'NO_MEDIA_PRESENT';
      const film = p.request.item.kind !== 'photo';
      const atEnd = film && p.durationMs !== undefined && p.position.running && p.position.ms + (this.now() - p.position.at) >= p.durationMs - END_MARGIN_MS;
      if (t.state === 'NO_MEDIA_PRESENT' || (stopped && !atEnd && (where?.uri ?? '') !== p.request.url)) {
        this.close('lost');
        throw new TargetError('unreachable', 'the TV lost our item while the app was stopped');
      }
    } catch (e) {
      if (isSilence(e) && this.silentSince === null) this.onSilence(this.clock.awake() - (LOST_MS - AFTER_GAP_MS));
      if (isSilence(e) || e instanceof TargetError) throw e;
      if (isFault(e)) this.onAlive();
    }
  }

  private async command(job: () => Promise<unknown>): Promise<void> {
    try {
      await this.run(async () => {
        this.lastAttemptAt = this.now();
        if (!this.closed) await job();
      });
      this.onAlive();
    } catch (e) {
      if (isSilence(e)) this.onSilence(this.clock.awake(), isLate(e));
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
    if (this.closed) return; // the last word is why it ended
    const at = patch.at ?? (patch.positionMs === undefined ? this.state.at : this.now());
    this.state = { ...this.state, ...patch, at };
    for (const fn of [...this.listeners]) fn(this.state);
  }

  private setCaps(patch: Partial<TargetCapabilities>): void {
    this.caps = { ...this.caps, ...patch };
    this.set({});
  }
}

/** After a gap, a TV that does not answer has this long to come back, not the whole `LOST_MS` again (Wi-Fi waking up). */
const AFTER_GAP_MS = 15_000;

function ignoreFaults(e: unknown): undefined {
  if (!isFault(e)) throw e;
  return undefined;
}
