import type { PageChannel } from '@/server/types';

import { AwakeClock } from '../dlna/awakeClock';
import { LOST_MS } from '../lost';
import {
  TargetError,
  type EndReason,
  type LoadRequest,
  type SubtitleStyle,
  type TargetCapabilities,
  type TargetDevice,
  type TargetSession,
  type TargetState,
} from '../types';
import type { BrowserLink } from './link';
import { readReport, type PageItem, type PageReport, type PhoneOrder } from './protocol';
import { clearInterval, clearTimeout, setInterval, setTimeout, type TimerHandle } from '@/platform/timers';

/** A reload of the page closes and opens the line within a second: not worth a "Reconnecting…". */
const RELOAD_MS = 1_500;
const PING_MS = 5_000;
/** The page answers every ping, and reports by itself at least every 5 s. */
const SILENT_MS = 12_000;
const BEAT_MS = 1_000;
const LOAD_TIMEOUT_MS = 15_000;
const ANSWER_TIMEOUT_MS = 6_000;

interface Waiting {
  n: number;
  done(): void;
  fail(e: TargetError): void;
}

/**
 * One page open in a TV's browser (product.md S-11, §3.7). The phone holds the whole state and sends it again each time
 * a page connects, so a reloaded page, or one that was away, goes on at the same place. Positions are the page's own.
 */
export class BrowserSession implements TargetSession {
  private state: TargetState;
  private caps: TargetCapabilities = {
    photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'styled', rotateVideo: true,
  };
  private readonly listeners = new Set<(s: TargetState) => void>();
  private item: PageItem | null = null;
  private volume = 1;
  private muted = false;

  private lastN = 0;
  private lastItem = 0;
  /** Reports older than this are about what was before the last order. */
  private minN = 0;
  private waiting: Waiting[] = [];
  private loading: Waiting | null = null;

  private page = '';
  private lastK = 0;
  private ip: string | undefined;
  private online = false;
  private heardAt: number;
  private pingAt = 0;
  private silentSince: number | null = null;
  private closed = false;
  private readonly clock: AwakeClock;
  private readonly beat: TimerHandle;
  private readonly offPage: () => void;
  private readyNow!: () => void;
  private readyFailed!: (e: TargetError) => void;
  /** The first page has connected and said hello. */
  readonly ready: Promise<void>;

  constructor(
    private readonly base: TargetDevice,
    private readonly channel: PageChannel,
    private readonly link: BrowserLink,
    private readonly now: () => number = Date.now,
  ) {
    this.state = { connection: 'connected', player: 'idle', positionMs: 0, at: now(), volume: 1, muted: false };
    this.ready = new Promise((resolve, reject) => {
      this.readyNow = resolve;
      this.readyFailed = reject;
    });
    this.ready.catch(() => {}); // connect() may have stopped listening
    this.clock = new AwakeClock(now, () => this.onWake());
    this.heardAt = this.clock.awake();
    this.offPage = channel.subscribe({
      onOpen: (ip) => this.onOpen(ip),
      onClose: () => this.onClose(),
      onMessage: (m) => this.onMessage(m),
    });
    this.beat = setInterval(() => this.onBeat(), BEAT_MS);
  }

  get device(): TargetDevice {
    return this.ip ? { ...this.base, ip: this.ip } : this.base;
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

  /** A load replaced by a newer one, or by stop(), resolves without doing anything: only the last one matters. */
  async load(request: LoadRequest): Promise<void> {
    this.mustBeOpen();
    const { item, url, title, subtitle, posterUrl, startMs, durationMs, caption, rotation } = request;
    this.dropLoad();
    this.item = {
      id: ++this.lastItem, kind: item.kind, url, title, subtitle, poster: posterUrl, startMs: Math.max(0, startMs), durationMs, paused: false,
      rotation: rotation ?? 0, caption: caption && { url: caption.url, style: caption.style },
    };
    this.set({ player: 'loading', positionMs: startMs, durationMs, error: undefined });
    const { id } = this.item;
    const answered = this.send({ t: 'load', item: this.item }, LOAD_TIMEOUT_MS);
    this.loading = this.waiting[this.waiting.length - 1];
    try {
      await answered;
    } catch (e) {
      if (!this.closed && this.item?.id === id) this.set({ player: 'failed', error: (e as TargetError).code });
      throw e;
    }
  }

  async play(): Promise<void> {
    const item = this.mustPlay();
    if (item.kind === 'photo') return;
    item.paused = false;
    await this.send({ t: 'play' });
  }

  async pause(): Promise<void> {
    const item = this.mustPlay();
    if (item.kind === 'photo') return;
    item.paused = true;
    await this.send({ t: 'pause' });
  }

  async seek(positionMs: number): Promise<void> {
    const item = this.mustPlay();
    if (item.kind === 'photo') return;
    const ms = Math.round(Math.max(0, positionMs));
    this.set({ positionMs: ms }); // also where a page that connects only now starts
    await this.send({ t: 'seek', ms });
  }

  async stop(): Promise<void> {
    this.mustBeOpen();
    this.dropLoad();
    this.item = null;
    this.set({ player: 'idle', positionMs: 0, durationMs: undefined, error: undefined });
    await this.send({ t: 'stop' });
  }

  async setVolume(volume: number): Promise<void> {
    this.mustBeOpen();
    if (!this.caps.volume) throw new TargetError('refused', 'this browser keeps its volume to itself');
    this.volume = Math.min(1, Math.max(0, volume));
    this.set({ volume: this.volume });
    await this.send({ t: 'volume', volume: this.volume });
  }

  async setMuted(muted: boolean): Promise<void> {
    this.mustBeOpen();
    this.muted = muted;
    await this.send({ t: 'muted', muted });
  }

  async setSubtitleStyle(style: SubtitleStyle): Promise<void> {
    this.mustBeOpen();
    if (this.item?.caption) this.item.caption.style = style;
    await this.send({ t: 'style', style });
  }

  async setRotation(degrees: 0 | 90 | 180 | 270): Promise<void> {
    const item = this.mustPlay();
    item.rotation = degrees;
    await this.send({ t: 'rotate', degrees });
  }

  async end(): Promise<void> {
    if (this.closed) return;
    // The server still sends what was queued before it closes the page.
    this.channel.send({ t: 'end', n: ++this.lastN });
    this.close('user');
  }

  // ---------------------------------------------------------------- the page

  /** Who it is comes with its "hello", right after; only then does it get anything. */
  private onOpen(ip: string): void {
    if (this.closed) return;
    this.online = true;
    this.ip = ip;
  }

  /** What a page needs to go on from here. */
  private sendAll(): void {
    const { player, positionMs } = this.state;
    const over = player === 'finished' || player === 'failed' || player === 'idle';
    const item = this.item && !over ? { ...this.item, startMs: this.item.kind === 'photo' ? 0 : positionMs } : null;
    this.minN = ++this.lastN;
    this.channel.send({ t: 'state', n: this.lastN, item, volume: this.volume, muted: this.muted });
  }

  private onClose(): void {
    if (this.closed || !this.online) return;
    this.online = false;
    // Left to the beat: a reload is back before that.
    this.heardAt = this.clock.awake() - SILENT_MS + RELOAD_MS;
  }

  private onMessage(message: unknown): void {
    const r = this.closed ? null : readReport(message);
    if (!r) return;
    if (r.page !== this.page) {
      if (r.t === 'hello' && r.fresh) this.page = r.page;
      else {
        // An older window of the same device took the line back; the two would go on stealing it from each other.
        this.channel.send({ t: 'replaced', n: ++this.lastN, page: r.page });
        return;
      }
    } else if (r.k <= this.lastK && r.t !== 'hello') return;
    this.lastK = r.k;
    this.online = true;
    this.heardAt = this.clock.awake();
    this.setCaps({ volume: r.canVolume });
    this.link.set({ state: 'connected', ip: this.ip, soundBlocked: r.blocked });
    if (r.t === 'hello') this.sendAll();
    else if (r.n >= this.minN) this.take(r);
    if (this.silentSince !== null) {
      this.silentSince = null;
      this.set({ connection: 'connected' });
    }
    const answered = this.waiting.filter((w) => w.n <= r.n);
    this.waiting = this.waiting.filter((w) => w.n > r.n);
    for (const w of answered) w.done();
    this.readyNow();
  }

  private take(r: PageReport): void {
    const patch: Partial<TargetState> = { volume: r.volume, muted: r.muted };
    const { item } = this;
    if (item && r.id === item.id) {
      // Paused or started at the TV itself: a reload must not undo it. While it waits for OK the user still wants it to play.
      if (!r.blocked && (r.player === 'playing' || r.player === 'paused')) item.paused = r.player === 'paused';
      Object.assign(patch, {
        player: r.player, positionMs: item.kind === 'photo' ? 0 : r.ms, at: this.now(), durationMs: item.kind === 'photo' ? undefined : (r.dur ?? item.durationMs),
        error: r.player === 'failed' ? (r.error ?? 'unknown') : undefined,
      } satisfies Partial<TargetState>);
    }
    const s = this.state;
    const same = (Object.keys(patch) as (keyof TargetState)[]).every((k) => k === 'at' || patch[k] === s[k]);
    // Subscribers hear from a playing film every second even if it stands still: that is how E-09 is noticed.
    if (!same || s.player === 'playing') this.set(patch);
  }

  // ---------------------------------------------------------------- connection

  private onBeat(): void {
    const t = this.clock.awake();
    if (this.closed || !this.page) return; // nobody has opened the link yet: people take their time
    if (t - this.pingAt >= PING_MS) {
      this.pingAt = t;
      this.channel.send({ t: 'ping', n: ++this.lastN });
    }
    if (this.silentSince === null) {
      if (t - this.heardAt < SILENT_MS) return;
      this.silentSince = t;
      this.set({ connection: 'reconnecting' });
    } else if (t - this.silentSince >= LOST_MS) this.close('lost');
  }

  /** The app slept, so it heard nothing: that says nothing about the TV. */
  private onWake(): void {
    if (this.closed) return;
    if (this.silentSince === null) this.heardAt = this.clock.awake();
    this.pingAt = 0;
  }

  private close(reason: EndReason): void {
    if (this.closed) return;
    this.set({ connection: 'ended', endReason: reason, player: 'idle' });
    this.closed = true;
    clearInterval(this.beat);
    this.clock.stop();
    this.offPage();
    this.channel.close();
    this.link.set(null);
    const gone = new TargetError('unreachable', 'the session has ended');
    this.readyFailed(gone);
    const left = this.waiting;
    this.waiting = [];
    for (const w of left) w.fail(gone);
  }

  // ---------------------------------------------------------------- plumbing

  /**
   * Resolves once the page has acted on it. When nobody is connected right now nothing is sent: the next page gets it
   * as part of the whole state.
   */
  private send(order: PhoneOrder, timeoutMs = ANSWER_TIMEOUT_MS): Promise<void> {
    const n = (this.minN = ++this.lastN);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((w) => w !== mine);
        reject(new TargetError('timeout', `no answer to ${order.t}`));
      }, timeoutMs);
      const settle = (fn: () => void) => () => {
        clearTimeout(timer);
        fn();
      };
      const mine: Waiting = { n, done: settle(resolve), fail: (e) => settle(() => reject(e))() };
      this.waiting.push(mine);
      this.channel.send({ ...order, n });
    });
  }

  private dropLoad(): void {
    const old = this.loading;
    this.loading = null;
    if (!old || !this.waiting.includes(old)) return;
    this.waiting = this.waiting.filter((w) => w !== old);
    old.done();
  }

  private mustBeOpen(): void {
    if (this.closed) throw new TargetError('unreachable', 'the session has ended');
  }
  private mustPlay(): PageItem {
    this.mustBeOpen();
    if (!this.item || this.state.player === 'failed') throw new TargetError('refused', 'nothing is loaded');
    return this.item;
  }

  private set(patch: Partial<TargetState>): void {
    if (this.closed) return; // the last word is why it ended
    const at = patch.at ?? (patch.positionMs === undefined ? this.state.at : this.now());
    this.state = { ...this.state, ...patch, at };
    for (const fn of [...this.listeners]) fn(this.state);
  }

  private setCaps(patch: Partial<TargetCapabilities>): void {
    if ((Object.keys(patch) as (keyof TargetCapabilities)[]).every((k) => patch[k] === this.caps[k])) return;
    this.caps = { ...this.caps, ...patch };
    this.set({});
  }
}
