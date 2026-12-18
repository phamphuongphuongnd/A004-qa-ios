/**
 * The Cast session (CONTEXT.md, product.md §3.1–3.3, 3.7–3.9): one TV, one queue, driven from the phone. No React here;
 * screens read `getSnapshot` / `getProgress` (useCast.ts) and call the methods below.
 *
 * Two rules keep fast taps and late answers harmless:
 * - A TV gets one playback command at a time. Methods only write what is WANTED (`Link.want`, latest wins) and `pump`
 *   sends it when the TV is free: ten taps on Next load the tenth item, not ten. Volume has its own lane.
 * - Every answer is checked against the item (`this.order`), the TV (`Link.closed`) or the attempt (`connectSeq`) it was
 *   for, and dropped when that is no longer the current one.
 */
import { formatPlayed, getDevice, deviceName, findDevice, pickTarget, rememberDevice, rememberFormat } from '@/db/repos/devices';
import { QueueStore } from '@/db/repos/queue';
import { addRecent } from '@/db/repos/recents';
import { clearResume, getResume, getRotation, saveResume, setRotation, type Rotation } from '@/db/repos/resume';
import { getSetting, setSettings } from '@/db/repos/settings';
import type { FormatCheck, MediaItem } from '@/media/types';
import type { WifiState } from '@/net/types';
import type { MediaCommand, NowPlayingInfo } from '@/playback/types';
import { isManual, pausePhoto, photoLeftMs, photoShownMs, resumePhoto, setPhotoSeconds, startPhoto, type PhotoSeconds, type PhotoTimer } from '@/queue/photoTimer';
import {
  addToQueue, createQueue, currentEntry, EMPTY_QUEUE, goTo, hasNext, indexOfEntry, moveEntry, nextIndex, nextRepeat, playNext, previousStep,
  removeEntry, restoreEntry, setRepeat, setShuffle, type Added, type Queue, type QueueEntry, type Removed, type Repeat,
} from '@/queue/queue';
import { addSleep, sleepAtEnd, sleepExpired, sleepIn, sleepLeftMs, sleepWarning, type SleepTimer } from '@/queue/sleepTimer';
import type { FetchEvent, ServerInfo } from '@/server/types';
import { LOST_MS } from '@/targets/lost';
import {
  TargetError, type Availability, type EndReason, type LoadRequest, type SubtitleStyle, type TargetDevice, type TargetKind, type TargetProvider, type TargetSession,
  type TargetState,
} from '@/targets/types';

import { supports, type CastOptions, type CastProgress, type CastPrompt, type CastResult, type CastSnapshot, type ConnectResult, type PlayStatus, type Problem, type ProblemCode } from './castTypes';
import { MediaError, type CaptionChoice, type CastDeps, type PreparedMedia } from './ports';
import { checkForTv, endedByThePhone, resumeAction } from './rules';

/** §3.7, E-09 */
export const STALL_MS = 10_000;
/** §3.2, E-06 */
export const SKIP_AFTER_ERROR_MS = 3000;
export const MAX_FAILURES = 3;
/** §3.10 */
export const RECENT_AFTER_MS = 5000;
/** §3.8b */
export const SAVE_EVERY_MS = 10_000;
const TICK_MS = 1000;
/** The last tick is older than this: the phone had stopped our timers (app in the background), the TV did not stand still. */
const FROZEN_MS = 5000;
const CONNECT_TIMEOUT_MS = 15_000;
/** Waiting for the user to open the link: a shorter break does not matter, and a phone can need 25 s for its address (A13). */
const WAIT_WITHOUT_WIFI_MS = 30_000;
const LOAD_TIMEOUT_MS = 20_000;
const COMMAND_TIMEOUT_MS = 8000;
/** "Stop casting" leaves nothing behind after 2 s (§3.8): the TV gets 1.5 s of them, the server and notification the rest. */
const END_TIMEOUT_MS = 1500;
const CLEANUP_TIMEOUT_MS = 400;
/** After a command the TV may still report its old state for a moment. */
const ECHO_MS = 2000;
const STALE_END_MS = 3000;
/** A failure this recent, when the network turns out to have changed, was the network's. */
const NETWORK_BLAME_MS = 5000;
/** Reading from a sleeping NAS is slow; longer than this is a failure. */
const PREPARE_TIMEOUT_MS = 30_000;
const SAVE_QUEUE_DELAY_MS = 1000;
const VOLUME_STEP = 0.05;

/** One item sent (or being sent) to the TV. */
interface Order {
  entry: QueueEntry;
  startMs: number;
  abort: AbortController;
  check: FormatCheck | null;
  prepared: PreparedMedia | null;
  /** The TV took it: its state from now on is about this item. */
  accepted: boolean;
  /** Seen loading or playing since it was sent: "finished" can be believed. */
  active: boolean;
  acceptedAt: number;
  failedAt: number;
  /** What the user wants. */
  paused: boolean;
  /** Photo: the TV has it. */
  shown: boolean;
  /** Raw position last reported, and when it last changed. */
  raw: number | null;
  movedAt: number;
  playedMs: number;
  counted: boolean;
  fetched: boolean;
  fetchAt: number;
  /** The connection broke while it was being sent. */
  reload: boolean;
}

interface Want {
  load: Order | null;
  stop: boolean;
  seek: number | null;
  paused: boolean | null;
  rotation: Rotation | null;
  style: SubtitleStyle | null;
}
const nothing = (): Want => ({ load: null, stop: false, seek: null, paused: null, rotation: null, style: null });

/** One connected TV. */
interface Link {
  session: TargetSession;
  deviceId: string;
  closed: boolean;
  off: (() => void)[];
  releaseKeys: (() => void) | null;
  want: Want;
  /** `pump` is running: a command is on its way. */
  busy: boolean;
  volume: { want: number | null; muted: boolean | null; busy: boolean; echoUntil: number };
  /** Until then, a state that contradicts the last play / pause or seek is an old one. */
  pauseEchoUntil: number;
  seekEcho: { until: number; target: number } | null;
  /** Files the TV may still be reading; all but the newest go once the newest was taken. */
  served: PreparedMedia[];
  /** The TV keeps a photo it has already read and does not ask again in the next round. */
  fetchedUrls: Set<string>;
  baseUrl: string | null;
  networkId: string | undefined;
  /** Address of the phone the TV reads from. */
  ip: string | undefined;
  /** The server could not start on the new address yet. */
  serverDue: boolean;
  wifiUp: boolean;
  reconnectTimer: unknown;
  /** `clock.now()` when the TV went silent: the date, which goes on while the app sleeps in the background. */
  silentAt: number | null;
}

/** Chosen by the user, not playing yet: waiting for a TV, for the format to be read, or for an answer. */
interface Proposal {
  entry: QueueEntry;
  /** The list it comes from; `fresh` = it replaces the queue. */
  queue: Queue;
  fresh: boolean;
  options: CastOptions;
  check: FormatCheck | null;
  abort: AbortController;
}

/** How to go on once connected: same item, same place. */
interface Continue {
  startMs: number;
  paused: boolean;
}

const codeOf = (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String(e.code) : e instanceof Error ? e.message : String(e));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export class CastController {
  private snap: CastSnapshot;
  private prog: CastProgress;
  private readonly listeners = new Set<() => void>();
  private readonly progressListeners = new Set<() => void>();
  private readonly store: QueueStore;

  private link: Link | null = null;
  private order: Order | null = null;
  private proposal: Proposal | null = null;
  /** Plays as soon as a TV is connected. */
  private pending: Proposal | null = null;
  private continueWith: Continue | null = null;
  /** Where the current item starts when it is played again. */
  private placeMs = 0;
  /** The queue entry the subtitle choice belongs to: kept when that entry loads again, even after "Queue finished". */
  private captionFor: number | null = null;

  private connectSeq = 0;
  private connectAbort: AbortController | null = null;
  private lastTargets: TargetDevice[] = [];
  private lastKind: TargetKind | undefined;
  /** Old sessions and attempts still closing: a new one waits for them, or they would shut down its server. */
  private closing: Promise<unknown> = Promise.resolve();
  private attempt: Promise<unknown> = Promise.resolve();

  private failures = 0;
  private photo: PhotoTimer | null = null;
  private photoHandle: unknown = null;
  private skipHandle: unknown = null;
  private tickHandle: unknown = null;
  private saveHandle: unknown = null;
  private savedAt = 0;
  private tickedAt = 0;
  private sleepTimer: SleepTimer | null = null;
  private music: readonly MediaItem[] = [];
  private musicOn: 'off' | 'playing' | 'paused' = 'off';
  /** Paused by its own button (S-16 "Music"): the photos go on, and the next one does not start it again. */
  private musicHeld = false;
  private markRead = false;
  private markedOn = false;
  private hostOn = false;
  private hostKey = '';
  private readonly offHost: () => void;
  private readonly offMusicKeys: () => void;

  constructor(private readonly deps: CastDeps) {
    this.store = new QueueStore(deps.db);
    this.snap = {
      phase: 'disconnected', tv: null, connectingTo: null, waitingForTv: false, queue: EMPTY_QUEUE, status: 'idle', problem: null, notice: null, prompt: null,
      checking: null, volume: undefined, profile: null, batteryHint: false, volumeKeys: 0, muted: false, photoSeconds: 5, sleep: null, caption: 'auto', captionOffsetMs: 0, hasMusic: false,
    };
    this.prog = { positionMs: 0, durationMs: undefined, atMono: deps.clock.mono(), running: false };
    this.offHost = deps.host.onCommand((c) => this.onHostCommand(c));
    this.offMusicKeys = deps.music.onKeys?.(() => this.musicKeys()) ?? (() => undefined);
  }

  // ---------------------------------------------------------------- reading

  /** Stable between changes (useSyncExternalStore). */
  getSnapshot = (): CastSnapshot => this.snap;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getProgress = (): CastProgress => this.prog;
  subscribeProgress = (listener: () => void): (() => void) => {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  };
  positionNow = (): number => {
    const p = this.prog;
    const pos = p.positionMs + (p.running ? Math.max(0, this.deps.clock.mono() - p.atMono) : 0);
    return p.durationMs ? Math.min(pos, p.durationMs) : pos;
  };
  /** null = off, or the length of the item is not known. */
  sleepLeftMs = (): number | null => (this.sleepTimer ? sleepLeftMs(this.sleepTimer, this.deps.clock.mono(), this.itemLeftMs()) : null);

  private set(given: Partial<CastSnapshot>): void {
    // What the file holds follows the item on the TV, whoever changed the order.
    const profile = this.order?.check?.profile ?? null;
    const patch = profile === this.snap.profile ? given : { ...given, profile };
    let changed = false;
    for (const k in patch) {
      if (!Object.is(this.snap[k as keyof CastSnapshot], patch[k as keyof CastSnapshot])) changed = true;
    }
    if (!changed) return;
    this.snap = { ...this.snap, ...patch };
    this.markCasting();
    this.syncHost();
    for (const l of [...this.listeners]) l();
  }

  private setProgress(positionMs: number, durationMs: number | undefined, running: boolean, atMono = this.deps.clock.mono()): void {
    this.prog = { positionMs: Math.max(0, positionMs), durationMs, atMono, running };
    for (const l of [...this.progressListeners]) l();
  }

  /** A failing disk or notification must never stop the film. */
  private safely(where: string, fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.deps.onError?.(where, e);
    }
  }

  // ---------------------------------------------------------------- start-up

  /** The queue of the last run (§3.1). Call once, after the first screen is drawn. Never connects by itself (§3.6). */
  restore(): void {
    this.readMark();
    if (this.snap.queue.entries.length || this.order) return;
    this.safely('restore', () => {
      const { queue, positionMs } = this.store.load();
      this.placeMs = positionMs;
      this.setProgress(positionMs, currentEntry(queue)?.item.durationMs, false);
      this.set({ queue, photoSeconds: getSetting(this.deps.db, 'photoSeconds') });
    });
  }

  /** Saved while something is on the TV, so the next start knows that the app was ended in the middle of it. */
  private markCasting(): void {
    const on = this.isCasting() && this.snap.status !== 'failed';
    if (on === this.markedOn) return;
    this.readMark(); // before it is overwritten
    this.markedOn = on;
    this.safely('mark', () => setSettings(this.deps.db, { castWasOn: on }));
  }

  private readMark(): void {
    if (this.markRead) return;
    this.markRead = true;
    this.safely('mark', () => {
      if (!getSetting(this.deps.db, 'castWasOn')) return;
      setSettings(this.deps.db, { castWasOn: false });
      if (!getSetting(this.deps.db, 'batteryHintShown') && endedByThePhone(this.deps.host.lastExit?.())) this.set({ batteryHint: true });
    });
  }

  /** "Fix it" or "Not now": the card does not come again. */
  batteryHintDone(): void {
    this.safely('mark', () => setSettings(this.deps.db, { batteryHintShown: true }));
    this.set({ batteryHint: false });
  }

  dispose(): void {
    this.flushQueue();
    if (this.link) this.closeLink(this.link, 'user');
    this.offHost();
    this.offMusicKeys();
    for (const h of [this.tickHandle, this.saveHandle]) this.deps.clock.clearTimeout(h);
  }

  // ---------------------------------------------------------------- connecting

  /**
   * S-10. `targets` = every way to reach this TV (they are remembered together); Cast first unless `kind` or
   * "Connect using" says otherwise.
   */
  async connect(targets: readonly TargetDevice[], options: { kind?: TargetKind; confirmed?: boolean } = {}): Promise<ConnectResult> {
    const known = findDevice(this.deps.db, targets);
    const target = pickTarget(targets, options.kind ?? known?.preferredKind);
    if (!target) return 'failed';
    const here = this.link?.session.device;
    if (here && here.id === target.id && here.kind === target.kind) return 'connected';
    if (this.link && this.isCasting() && !options.confirmed) return 'confirmSwitch';

    this.lastTargets = [...targets];
    this.lastKind = options.kind;
    const seq = ++this.connectSeq;
    this.connectAbort?.abort();
    const abort = (this.connectAbort = new AbortController());
    if (this.link) {
      // Same queue, same place, on the other TV (§3.1).
      if (this.isCasting()) this.continueWith = { startMs: this.order ? this.placeNow() : this.placeMs, paused: !!this.order?.paused };
      if (this.proposal) this.pending = this.proposal;
      this.closeLink(this.link, 'switch');
    }
    this.set({
      phase: 'connecting', tv: null, connectingTo: known ? deviceName(known) : target.name, problem: null,
      status: this.continueWith ? 'loading' : this.snap.status === 'finished' ? 'finished' : 'idle',
    });
    const before = this.attempt;
    const run = this.runConnect(target, targets, seq, abort.signal, before);
    this.attempt = run.catch(() => undefined);
    return run;
  }

  private async runConnect(target: TargetDevice, targets: readonly TargetDevice[], seq: number, signal: AbortSignal, before: Promise<unknown>): Promise<ConnectResult> {
    const stale = () => seq !== this.connectSeq;
    let code: ProblemCode = 'E-05';
    try {
      await this.within(before, 3000).catch(() => undefined);
      await this.closing;
      if (stale()) return 'cancelled';
      const provider = this.deps.providers[target.kind];
      if (!provider) throw new Error(`No provider for ${target.kind}`);
      const ready: Availability = await this.within(provider.availability(), CONNECT_TIMEOUT_MS);
      if (stale()) return 'cancelled';
      if (ready !== 'ready') {
        code = ready === 'noWifi' ? 'E-01' : ready === 'needsPermission' ? 'localNetwork' : 'E-05';
        throw new Error(ready);
      }
      // AirPlay reads the phone's file by itself (§1.1); every other kind needs the server.
      let server = target.kind === 'airplay' ? null : await this.deps.server.start();
      let wifi = await this.deps.network.wifi().catch(() => null);
      if (stale()) return 'cancelled';

      const limit = provider.connectTimeoutMs;
      const connecting = limit === null ? this.connectWhenOpened(provider, target, signal) : provider.connect(target, signal);
      let session: TargetSession;
      try {
        session = limit === null ? await connecting : await this.within(connecting, limit ?? CONNECT_TIMEOUT_MS);
        if (limit === null && !stale()) {
          // Minutes may have passed.
          server = this.deps.server.info() ?? server;
          wifi = await this.deps.network.wifi().catch(() => null);
        }
      } catch (e) {
        // It may still answer, after "Cancel" or the time limit: hang up then.
        connecting.then((s) => s.end()).catch(() => undefined);
        throw e;
      }
      if (stale()) {
        await this.within(session.end(), END_TIMEOUT_MS).catch(() => undefined);
        return 'cancelled';
      }
      this.open(session, targets, server, wifi?.networkId);
      return 'connected';
    } catch (e) {
      if (stale()) return 'cancelled';
      if (codeOf(e) === 'noWifi') code = 'E-01';
      this.deps.onError?.('connect', e);
      const tvName = this.snap.connectingTo;
      this.cleanUp(null);
      this.set({ phase: 'disconnected', connectingTo: null, status: 'idle' });
      this.problem(code, { tvName });
      return 'failed';
    }
  }

  /**
   * S-11: the user types the link on the TV, which takes minutes. The phone's address may change meanwhile: the link is
   * dead then, and a new one is opened. Without Wi-Fi there is nothing to wait for (E-01).
   */
  private async connectWhenOpened(provider: TargetProvider, target: TargetDevice, signal: AbortSignal): Promise<TargetSession> {
    const { clock, network, server } = this.deps;
    for (;;) {
      const { ip } = await server.start();
      const round = new AbortController();
      const cancel = () => round.abort();
      if (signal.aborted) cancel();
      signal.addEventListener('abort', cancel);
      let dead: 'noWifi' | 'moved' | null = null;
      let timer: unknown = null;
      const give = (why: 'noWifi' | 'moved') => {
        dead = why;
        cancel();
      };
      const off = network.onWifiChange((w) => {
        timer = this.clear(timer);
        if (!w.connected) timer = clock.setTimeout(() => give('noWifi'), WAIT_WITHOUT_WIFI_MS);
        else if (w.ip !== undefined && w.ip !== ip) give('moved');
      });
      try {
        const session = await provider.connect(target, round.signal);
        if (!dead) return session;
        await session.end();
      } catch (e) {
        if (signal.aborted || !dead) throw e;
      } finally {
        off();
        this.clear(timer);
        signal.removeEventListener('abort', cancel);
      }
      if (dead === 'noWifi') throw Object.assign(new Error('noWifi'), { code: 'noWifi' });
    }
  }

  /** "Cancel" while connecting, or S-10 closed without choosing: what was waiting for a TV is dropped, the old queue stays. */
  cancelConnect(): void {
    this.pending = null;
    const connecting = this.snap.phase === 'connecting';
    // After a lost connection nothing is waiting here: "Reconnect" must still know where to go on.
    if (connecting || this.snap.waitingForTv) this.continueWith = null;
    this.set({ waitingForTv: false });
    if (!connecting) return;
    this.connectSeq++;
    this.connectAbort?.abort();
    this.cleanUp(null);
    this.set({ phase: 'disconnected', connectingTo: null, status: 'idle' });
  }

  /** E-04 "Reconnect", E-05 "Try again". After a lost connection it goes on where it was. */
  reconnect(): Promise<ConnectResult> {
    return this.connect(this.lastTargets, { kind: this.lastKind, confirmed: true });
  }

  /**
   * "Play again" after the TV stopped it, "Reconnect and play": the same TV, the same place. Goes on at once when still
   * connected. `needsTv` never comes out: the last TV is asked again, and when that fails nothing waits for one.
   */
  async playAgain(): Promise<'started' | ConnectResult> {
    if (this.play() === 'started') return 'started';
    const result = await this.reconnect();
    if (result !== 'connected') this.cancelConnect();
    return result;
  }

  /** Time of the photo on the TV: 0…1, and whether it runs. null = no slideshow photo (S-16 bar). */
  photoNow(): { part: number; running: boolean } | null {
    if (!this.photo) return null;
    // Manual: nothing counts down; the piece of the photo on the TV is full.
    if (isManual(this.photo)) return { part: 1, running: false };
    const now = this.deps.clock.mono();
    return { part: Math.min(1, photoShownMs(this.photo, now) / Math.max(1, this.photo.totalMs)), running: this.photo.since !== null };
  }

  /** What "Test my TV" would interrupt: not null → "Start the test?" first (S-22). Paused and loading count too. */
  playingNow(): MediaItem | null {
    return this.isCasting() ? this.order!.entry.item : null;
  }

  private isCasting(): boolean {
    return !!this.order && ['loading', 'playing', 'paused', 'buffering', 'failed'].includes(this.snap.status);
  }

  private open(session: TargetSession, targets: readonly TargetDevice[], address: ServerInfo | null, networkId: string | undefined): void {
    const { db, clock, server, network } = this.deps;
    // The session may know more about the TV than the search did.
    const all = [session.device, ...targets.filter((t) => t.kind !== session.device.kind)];
    let deviceId = '';
    let name = session.device.name;
    this.safely('remember TV', () => {
      const row = rememberDevice(db, all, clock.now());
      deviceId = row.id;
      name = deviceName(row);
    });
    const link: Link = {
      session, deviceId, closed: false, off: [], releaseKeys: null, want: nothing(), busy: false,
      volume: { want: null, muted: null, busy: false, echoUntil: 0 }, pauseEchoUntil: 0, seekEcho: null, served: [], fetchedUrls: new Set(),
      baseUrl: address?.baseUrl ?? null, ip: address?.ip, serverDue: false, networkId, wifiUp: true, reconnectTimer: null, silentAt: null,
    };
    this.link = link;
    const state = session.getState();
    this.set({
      phase: 'connected', connectingTo: null, problem: null, notice: null, waitingForTv: false,
      tv: { deviceId, name, target: session.device, capabilities: session.capabilities },
      volume: state.volume, muted: state.muted ?? false,
    });
    link.off.push(
      session.subscribe((s) => this.onTargetState(link, s)),
      server.onFetch((e) => this.onFetch(link, e)),
      network.onWifiChange((w) => this.onWifi(link, w)),
    );
    this.settingsChanged();
    this.startTicking();

    const pending = this.pending;
    const goOn = this.continueWith;
    this.pending = null;
    this.continueWith = null;
    const entry = currentEntry(this.snap.queue);
    // Neither: connected only, nothing plays until the user picks something.
    if (pending) this.evaluate(pending);
    else if (goOn && entry) this.startLoad(entry, goOn.startMs, { paused: goOn.paused });
  }

  /** Settings → "Volume buttons control TV" was switched, or a TV was connected. */
  settingsChanged(): void {
    const link = this.link;
    if (!link) return;
    const on = link.session.capabilities.volume && getSetting(this.deps.db, 'volumeKeysControlTv');
    if (on && !link.releaseKeys) link.releaseKeys = this.deps.host.captureVolumeKeys((d) => this.volumeStep(d));
    else if (!on && link.releaseKeys) {
      link.releaseKeys();
      link.releaseKeys = null;
    }
  }

  // ---------------------------------------------------------------- ending

  /** "Stop casting" / "Disconnect". The queue stays. Resolves when everything is released (2 s at most, §3.8). */
  async stopCasting(): Promise<void> {
    if (this.link) this.end('user');
    else this.cancelConnect();
    this.set({ problem: null });
    await this.closing;
  }

  private end(reason: EndReason): void {
    const link = this.link;
    if (!link) return;
    const casting = this.isCasting();
    const tvName = this.snap.tv?.name ?? null;
    const item = this.order?.entry.item ?? null;
    if ((reason === 'lost' || reason === 'networkChanged') && casting) this.continueWith = { startMs: this.placeNow(), paused: !!this.order?.paused };
    this.closeLink(link, reason);
    this.set({ phase: 'disconnected', tv: null, status: 'idle', problem: null, sleep: null });
    const code: ProblemCode | null = reason === 'lost' ? 'E-04' : reason === 'networkChanged' ? 'E-03' : reason === 'takenOver' ? 'takenOver' : null;
    if (code) this.problem(code, { tvName, item });
  }

  private closeLink(link: Link, reason: EndReason | 'switch'): void {
    this.leaveItem();
    this.placeMs = this.placeNow();
    link.closed = true;
    link.off.forEach((off) => off());
    link.releaseKeys?.();
    this.deps.clock.clearTimeout(link.reconnectTimer);
    this.order?.abort.abort();
    this.order = null;
    this.link = null;
    this.dropProposal();
    this.stopTimers();
    this.setProgress(this.placeMs, this.prog.durationMs, false);
    this.flushQueue();
    if (reason !== 'switch') {
      this.sleepTimer = null;
      this.music = [];
      this.musicHeld = false;
      this.stopMusic();
      this.set({ hasMusic: false });
    } else if (this.musicOn === 'playing') {
      this.deps.music.pause();
      this.musicOn = 'paused';
    }
    for (const p of link.served) this.safely('release', () => p.release());
    this.cleanUp(link.session, reason === 'switch');
  }

  /** Ends the session on the TV, then the server (its links die with it) and the notification. Never rejects. */
  private cleanUp(session: TargetSession | null, keepHost = false): void {
    const { server, host } = this.deps;
    const before = Promise.all([this.closing, this.within(this.attempt, 3000).catch(() => undefined)]);
    const ended = session ? this.within(session.end(), END_TIMEOUT_MS).catch((e: unknown) => this.deps.onError?.('end', e)) : Promise.resolve();
    const hostWasOn = this.hostOn;
    if (!keepHost) this.hostOn = false;
    this.closing = (async () => {
      await Promise.all([before, ended]);
      const rest: Promise<unknown>[] = [server.stop()];
      if (!keepHost && hostWasOn) rest.push(host.stop());
      await this.within(Promise.allSettled(rest), CLEANUP_TIMEOUT_MS);
    })().catch((e: unknown) => this.deps.onError?.('clean up', e));
  }

  private stopTimers(): void {
    const { clock } = this.deps;
    clock.clearTimeout(this.photoHandle);
    clock.clearTimeout(this.skipHandle);
    this.photoHandle = this.skipHandle = null;
    this.photo = null;
  }

  // ---------------------------------------------------------------- choosing what to play

  /**
   * "Cast", "Cast all", "Play all", tapping a file, "Start slideshow": the list becomes the queue, from the tapped item.
   * A question (`prompt`) may come first; the old queue keeps playing until it is answered.
   */
  cast(items: readonly MediaItem[], options: CastOptions = {}): CastResult {
    const { queue, truncated } = createQueue(items, options, this.deps.random);
    const entry = currentEntry(queue);
    if (!entry) return { result: items.length ? 'locked' : 'empty', truncated: false };
    return { result: this.propose({ entry, queue, fresh: true, options, check: null, abort: new AbortController() }), truncated };
  }

  /** Tapping an item in the queue (S-13). */
  playEntry(id: number): 'started' | 'needsTv' {
    const at = indexOfEntry(this.snap.queue, id);
    const queue = goTo(this.snap.queue, at);
    const entry = currentEntry(queue);
    if (at < 0 || !entry) return 'started';
    return this.propose({ entry, queue, fresh: false, options: {}, check: null, abort: new AbortController() });
  }

  private propose(p: Proposal): 'started' | 'needsTv' {
    this.dropProposal();
    if (this.link) {
      this.evaluate(p);
      return 'started';
    }
    this.pending = p;
    this.continueWith = null;
    this.set({ waitingForTv: true });
    return 'needsTv';
  }

  private dropProposal(): void {
    this.proposal?.abort.abort();
    this.proposal = null;
    this.set({ prompt: null, checking: null });
  }

  private evaluate(p: Proposal): void {
    this.proposal = p;
    const { item } = p.entry;
    const caps = this.link!.session.capabilities;
    // Photos are converted to what every TV shows; what this TV cannot show at all is reported by the load itself.
    if (item.kind === 'photo' || !supports(caps, item.kind)) return this.commit(p, 0);
    this.set({ checking: item, prompt: null });
    void this.checkFormat(item, p.abort.signal).then((check) => {
      if (this.proposal !== p || !this.link) return;
      p.check = check;
      this.set({ checking: null });
      if (check && check.verdict !== 'good' && this.warnsAboutFormats()) this.set({ prompt: { type: 'format', item, check } });
      else this.offerResume(p);
    });
  }

  private warnsAboutFormats(): boolean {
    const { db } = this.deps;
    return getSetting(db, 'warnAboutFormats') && !getSetting(db, 'formatWarningsOff').includes(this.link?.deviceId ?? '');
  }

  /** null = could not be read; the load will say why. */
  private async checkFormat(item: MediaItem, signal: AbortSignal): Promise<FormatCheck | null> {
    const deviceId = this.link?.deviceId ?? '';
    try {
      const check = await this.within(this.deps.media.check(item, signal), PREPARE_TIMEOUT_MS);
      const { db } = this.deps;
      return checkForTv(check, formatPlayed(db, deviceId, check.formatKey), getDevice(db, deviceId)?.testResult ?? null, item);
    } catch (e) {
      if (!signal.aborted && !(e instanceof MediaError)) this.deps.onError?.('format check', e);
      return null;
    }
  }

  /** S-29, only for an item the user picked and a TV that can seek. */
  private offerResume(p: Proposal): void {
    const { item } = p.entry;
    const saved = this.link?.session.capabilities.seek ? getResume(this.deps.db, item.key) : null;
    if (!saved) return this.commit(p, 0);
    this.set({ prompt: { type: 'resume', item, positionMs: saved.positionMs, durationMs: saved.durationMs } });
  }

  private promptOf(type: CastPrompt['type']): Proposal | null {
    return this.snap.prompt?.type === type ? this.proposal : null;
  }
  /** S-18: "Try anyway". */
  tryAnyway(dontAskAgain = false): void {
    const p = this.promptOf('format');
    if (!p) return;
    const id = this.link?.deviceId;
    if (dontAskAgain && id) {
      this.safely('settings', () => {
        const off = getSetting(this.deps.db, 'formatWarningsOff');
        if (!off.includes(id)) setSettings(this.deps.db, { formatWarningsOff: [...off, id] });
      });
    }
    this.set({ prompt: null });
    this.offerResume(p);
  }
  /** S-18: "Skip" = the next item of the same list, or nothing when it was the last. */
  skipPrompted(): void {
    const p = this.promptOf('format');
    if (!p) return;
    const at = nextIndex(p.queue, 'skip');
    if (at === null || p.queue.entries.length < 2) return this.dismissPrompt();
    const queue = goTo(p.queue, at);
    this.evaluate({ ...p, queue, entry: currentEntry(queue)!, check: null });
  }
  /** S-29: "Resume from 12:40" / "Start over". */
  answerResume(resume: boolean): void {
    const prompt = this.snap.prompt;
    const p = this.promptOf('resume');
    if (p && prompt?.type === 'resume') this.commit(p, resume ? prompt.positionMs : 0);
  }
  /** A prompt swiped away: nothing is cast, what was playing goes on. */
  dismissPrompt(): void {
    this.dropProposal();
  }

  private commit(p: Proposal, startMs: number): void {
    this.proposal = null;
    this.set({ prompt: null, checking: null });
    let entry: QueueEntry | null = p.entry;
    if (p.fresh) {
      this.leaveItem();
      this.stopMusic();
      const show = p.options.slideshow;
      this.music = show?.music ?? [];
      this.musicHeld = false;
      this.set({ queue: p.queue, photoSeconds: show?.seconds ?? getSetting(this.deps.db, 'photoSeconds'), hasMusic: this.music.length > 0 });
      this.saveQueueSoon();
    } else {
      // The queue may have been edited while the question was open.
      const at = indexOfEntry(this.snap.queue, p.entry.id);
      if (at < 0) return;
      this.changeItem(at);
      entry = currentEntry(this.snap.queue);
    }
    this.failures = 0;
    if (entry) this.startLoad(entry, startMs, { check: p.check });
  }

  // ---------------------------------------------------------------- sending an item

  private changeItem(index: number): void {
    if (index === this.snap.queue.index) return;
    this.leaveItem();
    this.placeMs = 0;
    this.set({ queue: goTo(this.snap.queue, index) });
    this.saveQueueSoon();
  }

  private startLoad(entry: QueueEntry, startMs: number, o: { check?: FormatCheck | null; paused?: boolean } = {}): void {
    const link = this.link;
    if (!link) return;
    const last = this.order;
    last?.abort.abort();
    this.stopTimers();
    const now = this.deps.clock.mono();
    const order: Order = {
      entry, startMs, abort: new AbortController(), check: o.check ?? (last?.entry.id === entry.id ? last.check : null), prepared: null, accepted: false, active: false, acceptedAt: 0, failedAt: 0,
      paused: o.paused ?? false, shown: false, raw: null, movedAt: now, playedMs: 0, counted: last?.entry.id === entry.id && last.counted, fetched: false, fetchAt: 0, reload: false,
    };
    this.order = order;
    this.placeMs = startMs;
    link.want = { ...nothing(), load: order };
    link.seekEcho = null;
    this.setProgress(startMs, entry.item.durationMs, false);
    this.set({ status: 'loading', problem: null, ...(this.captionFor === entry.id ? null : { caption: 'auto' as const, captionOffsetMs: 0 }) });
    this.captionFor = entry.id;
    if (!this.hostOn) {
      this.hostOn = true;
      this.hostKey = '';
      const info = this.nowPlaying();
      if (info) this.deps.host.start(info).catch((e: unknown) => this.deps.onError?.('notification', e));
    }
    void this.pump(link);
  }

  /** Sends what is wanted, one command at a time, until nothing is left to send. */
  private async pump(link: Link): Promise<void> {
    if (link.busy) return;
    link.busy = true;
    const s = link.session;
    try {
      while (!link.closed && this.snap.phase !== 'reconnecting') {
        const w = link.want;
        if (w.load) {
          const order = w.load;
          w.load = null;
          await this.sendItem(link, order);
        } else if (w.stop) {
          w.stop = false;
          await this.command('stop', s.stop());
        } else if (w.seek !== null) {
          const target = w.seek;
          w.seek = null;
          link.seekEcho = { until: Infinity, target };
          await this.command('seek', s.seek(target));
          link.seekEcho = { until: this.deps.clock.mono() + ECHO_MS, target };
        } else if (w.paused !== null) {
          const paused = w.paused;
          w.paused = null;
          link.pauseEchoUntil = Infinity;
          await this.command(paused ? 'pause' : 'play', paused ? s.pause() : s.play());
          link.pauseEchoUntil = this.deps.clock.mono() + ECHO_MS;
        } else if (w.rotation !== null) {
          const degrees = w.rotation;
          w.rotation = null;
          if (s.setRotation) await this.command('rotate', s.setRotation(degrees));
        } else if (w.style) {
          const style = w.style;
          w.style = null;
          if (s.setSubtitleStyle) await this.command('subtitle style', s.setSubtitleStyle(style));
        } else break;
      }
    } finally {
      link.busy = false;
    }
  }

  /** A command that fails changes nothing here: the TV's own state, a second later, is the truth. */
  private async command(name: string, sent: Promise<void>): Promise<void> {
    try {
      await this.within(sent, COMMAND_TIMEOUT_MS);
    } catch (e) {
      this.deps.onError?.(name, e);
    }
  }

  private async sendItem(link: Link, order: Order): Promise<void> {
    const { item } = order.entry;
    const { db, media } = this.deps;
    const live = () => !link.closed && this.order === order;
    const { signal } = order.abort;
    const { session } = link;
    let sent = false;
    try {
      if (!supports(session.capabilities, item.kind)) throw new TargetError('unsupported', 'kindNotSupported');
      if (!order.check && item.kind !== 'photo') order.check = await this.checkFormat(item, signal);
      if (!live()) return;
      this.set({});
      const rotation = getRotation(db, item.key);
      const style: SubtitleStyle = { size: getSetting(db, 'subtitleSize'), background: getSetting(db, 'subtitleBackground') };
      const preparing = media.prepare(
        {
          item, targetKind: session.device.kind, capabilities: session.capabilities, rotation, photoQuality: getSetting(db, 'photoQuality'),
          caption: this.snap.caption, captionOffsetMs: this.snap.captionOffsetMs, subtitleStyle: style,
        },
        signal,
      );
      let prepared: PreparedMedia;
      try {
        prepared = await this.within(preparing, PREPARE_TIMEOUT_MS);
      } catch (e) {
        preparing.then((p) => p.release()).catch(() => undefined);
        throw e;
      }
      if (!live()) {
        this.safely('release', () => prepared.release());
        return;
      }
      order.prepared = prepared;
      link.served.push(prepared);
      order.fetched = prepared.url !== '' && link.fetchedUrls.has(prepared.url);
      const durationMs = item.durationMs ?? prepared.durationMs;
      if (durationMs && !item.durationMs) this.setProgress(order.startMs, durationMs, false);
      const request: LoadRequest = {
        item, url: prepared.url, mime: prepared.mime, title: item.name, subtitle: item.artist ?? item.folder, posterUrl: prepared.posterUrl,
        startMs: session.capabilities.seek ? order.startMs : 0, durationMs, caption: prepared.caption,
        rotation: session.capabilities.rotateVideo && item.kind === 'video' ? rotation : undefined,
      };
      sent = true;
      await this.within(session.load(request), LOAD_TIMEOUT_MS);
      if (link.closed) return;
      // The TV has let go of everything before this one.
      for (const p of link.served) if (p !== prepared) this.safely('release', () => p.release());
      link.served = [prepared];
      if (!live()) return;
      order.accepted = true;
      order.acceptedAt = order.movedAt = order.fetchAt = this.deps.clock.mono();
      if (order.paused && item.kind !== 'photo') link.want.paused = true;
      const state = session.getState();
      // Right after loading, "finished" or "failed" may still be about the item before.
      if (order.active || (state.player !== 'finished' && state.player !== 'failed' && state.player !== 'idle')) this.onPlayer(link, order, state);
      this.checkShown(link, order);
    } catch (e) {
      // After a time-out the TV may still start reading it: it is let go with the next item.
      if (sent && order.prepared && codeOf(e) !== 'timeout') {
        const p = order.prepared;
        link.served = link.served.filter((x) => x !== p);
        this.safely('release', () => p.release());
      }
      if (live()) this.fail(link, order, e);
    }
  }

  // ---------------------------------------------------------------- what the TV says

  private onTargetState(link: Link, s: TargetState): void {
    if (link.closed) return;
    if (s.connection === 'ended') return this.end(s.endReason ?? 'user');
    // The TV's messages arrive even while our timers are stopped.
    if (this.endIfSleepDue()) return;
    this.saveIfDue();
    if (link.volume.want === null && link.volume.muted === null && !link.volume.busy && this.deps.clock.mono() >= link.volume.echoUntil) {
      this.set({ volume: s.volume ?? this.snap.volume, muted: s.muted ?? this.snap.muted });
    }
    if (s.connection === 'reconnecting') return this.enterReconnecting(link);
    if (this.snap.phase === 'reconnecting') {
      this.leaveReconnecting(link);
      return;
    }
    const order = this.order;
    if (!order) return;
    if (!order.accepted) {
      if (link.busy && !link.want.load && order.prepared && (s.player === 'loading' || s.player === 'playing' || s.player === 'buffering')) order.active = true;
      return;
    }
    this.onPlayer(link, order, s);
  }

  private onPlayer(link: Link, order: Order, s: TargetState): void {
    if (this.snap.status === 'failed' || this.snap.status === 'stopped' || this.snap.status === 'finished') return;
    const { item } = order.entry;
    const now = this.deps.clock.mono();
    if (item.kind === 'photo') {
      // The phone's timer moves photos on; TVs report anything from "playing" to "finished" for them. Once the TV has read
      // the photo, a "failed" of its player is about the player: a DLNA load that "never started" after 30 s (Kodi).
      if (s.player === 'failed') return void (order.shown || this.fail(link, order, new TargetError(s.error ?? 'unknown')));
      else if (s.player !== 'loading') this.checkShown(link, order);
      return;
    }
    if (s.player === 'failed') return this.fail(link, order, new TargetError(s.error ?? 'unknown'));
    if (s.player === 'finished') {
      // So soon, without ever playing: most likely the end of the item before. `tick` looks again.
      if (!order.active && now - order.acceptedAt < STALE_END_MS) return;
      return this.onEnded(order);
    }
    const durationMs = s.durationMs || this.prog.durationMs;
    if (s.player === 'idle') {
      if (!order.active) return;
      // Some TVs just go idle at the end; anywhere else somebody pressed Stop on the TV.
      if (durationMs && (order.raw ?? 0) >= durationMs - 3000) return this.onEnded(order);
      this.leaveItem();
      this.placeMs = this.placeNow();
      order.abort.abort();
      this.order = null;
      this.stopMusic();
      this.setProgress(this.placeMs, durationMs, false);
      this.set({ status: 'stopped' });
      return this.problem('takenOver', { item });
    }
    order.active = true;

    // Position: what the TV measured, moved on to now.
    const old = link.seekEcho && (now < link.seekEcho.until ? Math.abs(s.positionMs - link.seekEcho.target) > 5000 : false);
    if (!old && link.want.seek === null) {
      const moved = order.raw === null ? 0 : s.positionMs - order.raw;
      if (moved !== 0) {
        order.movedAt = now;
        if (this.snap.problem?.code === 'E-09' && (order.fetched || !order.prepared?.url)) this.set({ problem: null });
      }
      // A jump is a seek, not time watched.
      if (s.player === 'playing' && moved > 0 && moved <= 5000) order.playedMs += moved;
      order.raw = s.positionMs;
    }

    if (s.player === 'playing' || s.player === 'paused') {
      const paused = s.player === 'paused';
      const pauseSettled = link.want.paused === null && now >= link.pauseEchoUntil;
      // Paused with the TV's own remote, or the answer to our own command.
      if (paused !== order.paused && pauseSettled) {
        order.paused = paused;
        order.movedAt = now;
      }
    }
    const status: PlayStatus = order.paused && (s.player === 'playing' || s.player === 'paused') ? 'paused' : s.player;
    if (!old && link.want.seek === null) {
      const lag = s.player === 'playing' ? clamp(this.deps.clock.now() - s.at, 0, 5000) : 0;
      this.setProgress(s.positionMs, durationMs, status === 'playing', now - lag);
    } else if (this.prog.running !== (status === 'playing')) this.setProgress(this.positionNow(), durationMs, status === 'playing');
    this.set({ status });
    if (!order.counted && order.playedMs >= RECENT_AFTER_MS) this.countPlayed(link, order);
  }

  /** It really plays on this TV (§3.10 Recent, §3.4 format memory). */
  private countPlayed(link: Link, order: Order): void {
    order.counted = true;
    this.failures = 0;
    const { db, clock } = this.deps;
    this.safely('recent', () => {
      addRecent(db, order.entry.item, this.snap.tv?.name ?? null, clock.now());
      if (order.check?.formatKey) rememberFormat(db, link.deviceId, order.check.formatKey, true, clock.now());
    });
  }

  /** The TV asked for the file: the only proof that it really loads it (§3.7). */
  private onFetch(link: Link, e: FetchEvent): void {
    if (link.closed) return;
    const order = this.order;
    if (e.done) link.fetchedUrls.add(e.url);
    if (!order?.prepared || order.prepared.url !== e.url) return;
    order.fetched = true;
    order.fetchAt = this.deps.clock.mono();
    if (order.accepted) this.checkShown(link, order);
  }

  // ---------------------------------------------------------------- photos (§3.3)

  /**
   * A photo is "on the TV" once the TV took it AND asked our server for its file, whole or not (§3.7: not the TV's word
   * alone). What the TV says about its player does not count for a photo, nor any position: Kodi draws photos outside its
   * player, which stays "loading" or STOPPED at 0 (A13 + Kodi, 18/12).
   */
  private checkShown(link: Link, order: Order): void {
    if (order.entry.item.kind !== 'photo' || order.shown || !order.accepted || this.snap.phase !== 'connected') return;
    if (this.snap.status !== 'loading') return; // given up meanwhile
    const url = order.prepared!.url;
    if (url !== '' && !order.fetched && !link.fetchedUrls.has(url)) return;
    order.shown = true;
    this.failures = 0;
    this.skipHandle = this.clear(this.skipHandle);
    this.safely('recent', () => addRecent(this.deps.db, order.entry.item, this.snap.tv?.name ?? null, this.deps.clock.now()));
    this.photo = startPhoto(this.snap.photoSeconds, this.deps.clock.mono());
    if (order.paused) this.photo = pausePhoto(this.photo, this.deps.clock.mono());
    this.set({ status: order.paused ? 'paused' : 'playing', problem: null });
    this.armPhoto();
    this.syncMusic();
  }

  private armPhoto(): void {
    const { clock } = this.deps;
    this.photoHandle = this.clear(this.photoHandle);
    if (!this.photo || this.photo.since === null || isManual(this.photo)) return;
    this.photoHandle = clock.setTimeout(() => {
      this.photoHandle = null;
      if (!this.photo || !this.order || this.endIfSleepDue()) return;
      // However late this fires, it moves ONE photo on: the next one is timed from when the TV has it.
      if (photoLeftMs(this.photo, clock.mono()) > 0) this.armPhoto();
      else this.onEnded(this.order);
    }, photoLeftMs(this.photo, clock.mono()));
  }

  private clear(handle: unknown): null {
    if (handle !== null) this.deps.clock.clearTimeout(handle);
    return null;
  }

  // ---------------------------------------------------------------- background music

  /** Music goes with the photos: pauses with them, and while a video of a mixed queue plays. */
  private syncMusic(): void {
    const order = this.order;
    const play = !this.musicHeld && !!order && !order.paused && order.entry.item.kind === 'photo';
    if (this.musicOn === 'off') {
      // It begins with the first photo that is really on the TV.
      if (!play || !order.shown || !this.music.length) return;
      this.musicOn = 'playing';
      return this.safely('music', () => this.deps.music.start(this.music));
    }
    if (play === (this.musicOn === 'playing')) return;
    this.musicOn = play ? 'playing' : 'paused';
    this.safely('music', () => (play ? this.deps.music.resume() : this.deps.music.pause()));
  }

  /** Play / Pause of a headset or the lock screen that reached the music instead of the cast (L-10). */
  private musicKeys(): void {
    if (this.musicOn !== 'off' && this.order) this.togglePlay();
  }

  /** S-16 "Change music", while casting. `[]` = no music. Begins at once when a photo is showing. */
  setMusic(tracks: readonly MediaItem[]): void {
    if (!this.link) return;
    this.stopMusic();
    this.music = tracks;
    this.musicHeld = false;
    this.set({ hasMusic: tracks.length > 0 });
    this.syncMusic();
  }

  /** Only the music: the photos go on. */
  pauseMusic(): void {
    this.musicHeld = true;
    this.syncMusic();
  }

  /** While the slideshow itself is paused the music waits for it (product.md §3.3). */
  resumeMusic(): void {
    this.musicHeld = false;
    this.syncMusic();
  }

  /** "Phone volume" of the music, 0…1. */
  setMusicVolume(volume: number): void {
    this.safely('music', () => this.deps.music.setVolume(volume));
  }

  private stopMusic(): void {
    if (this.musicOn === 'off') return;
    this.musicOn = 'off';
    this.safely('music', () => this.deps.music.stop());
  }

  // ---------------------------------------------------------------- end of an item, errors

  private onEnded(order: Order): void {
    const { item } = order.entry;
    if (item.kind !== 'photo') {
      this.failures = 0;
      this.safely('resume', () => {
        clearResume(this.deps.db, item.key);
        if (order.check?.formatKey && this.link && order.raw) rememberFormat(this.deps.db, this.link.deviceId, order.check.formatKey, true, this.deps.clock.now());
      });
      // So that leaving it does not save "48:04 of 48:05" again.
      this.setProgress(0, this.prog.durationMs, false);
      order.raw = null;
    }
    if (this.sleepTimer?.mode === 'endOfItem') return this.endBySleep();
    const q = this.snap.queue;
    const next = nextIndex(q, 'ended');
    if (item.kind === 'photo' && (next === q.index || q.entries.length === 1)) {
      // The same photo again: leave it on the TV, without a flicker.
      this.photo = startPhoto(this.snap.photoSeconds, this.deps.clock.mono());
      return this.armPhoto();
    }
    if (next === null) return this.finishQueue();
    if (next === q.index) this.placeMs = 0;
    else this.changeItem(next);
    this.startLoad(currentEntry(this.snap.queue)!, 0);
    this.syncMusic();
  }

  /** "Queue finished": the TV stops, the session stays (§3.2). */
  private finishQueue(): void {
    this.leaveItem();
    this.order?.abort.abort();
    this.order = null;
    this.stopTimers();
    this.stopMusic();
    this.placeMs = 0;
    this.setProgress(0, this.prog.durationMs, false);
    this.set({ status: 'finished', problem: null });
    this.saveQueueSoon();
    this.stopPicture();
  }

  private stopPicture(): void {
    if (!this.link) return;
    this.link.want = { ...nothing(), stop: true };
    void this.pump(this.link);
  }

  private problem(code: ProblemCode, more: Partial<Problem> = {}): void {
    this.set({ problem: { code, tvName: this.snap.tv?.name ?? null, item: null, autoSkip: false, nextAtMono: null, tooMany: false, ...more } });
  }

  private skipTime(autoSkip: boolean): number | null {
    return autoSkip ? this.deps.clock.mono() + SKIP_AFTER_ERROR_MS : null;
  }
  /** Until the next item starts by itself after an error. */
  nextItemInMs = (): number | null => {
    const at = this.snap.problem?.nextAtMono ?? null;
    return at === null ? null : Math.max(0, at - this.deps.clock.mono());
  };

  private fail(link: Link, order: Order, e: unknown): void {
    const { clock, db } = this.deps;
    const { item } = order.entry;
    const media = e instanceof MediaError ? e.code : null;
    if (this.snap.phase === 'reconnecting') {
      // The connection broke, not the file: sent again once it is back.
      order.reload = true;
      return;
    }
    this.deps.onError?.('play', e);
    const code: ProblemCode = media === 'notFound' ? 'E-08' : media === 'offline' ? 'E-07' : 'E-06';
    const reason: Problem['reason'] =
      media === 'unreadable' ? 'unreadable' : e instanceof TargetError ? (e.message === 'kindNotSupported' ? 'kindNotSupported' : e.code) : code === 'E-06' ? 'unknown' : undefined;
    if (reason === 'unsupported' && order.check?.formatKey) {
      this.safely('format', () => rememberFormat(db, link.deviceId, order.check!.formatKey, false, clock.now()));
    }
    this.leaveItem();
    this.placeMs = this.placeNow();
    this.setProgress(this.placeMs, this.prog.durationMs, false);
    order.abort.abort();
    this.stopTimers();
    link.want = nothing();
    order.failedAt = clock.mono();
    this.failures++;
    const tooMany = this.failures >= MAX_FAILURES;
    const autoSkip = !tooMany && nextIndex(this.snap.queue, 'skip') !== null;
    this.set({ status: tooMany ? 'stopped' : 'failed' });
    this.problem(code, { item, reason, check: order.check ?? undefined, autoSkip, nextAtMono: this.skipTime(autoSkip), tooMany });
    if (tooMany) {
      this.failures = 0;
      this.stopMusic();
      this.stopPicture();
    } else if (autoSkip) {
      this.skipHandle = clock.setTimeout(() => {
        this.skipHandle = null;
        if (!this.endIfSleepDue()) this.next();
      }, SKIP_AFTER_ERROR_MS);
    } else this.stopMusic();
  }

  // ---------------------------------------------------------------- connection lost (§3.7)

  private onWifi(link: Link, { connected, networkId, ip }: WifiState): void {
    if (link.closed) return;
    if (connected && networkId !== undefined && link.networkId !== undefined && networkId !== link.networkId) return this.end('networkChanged');
    link.wifiUp = connected;
    if (!connected) this.enterReconnecting(link);
    else {
      link.networkId ??= networkId;
      // The router gave the phone another address without a break. The same event often comes several times.
      const moved = ip !== undefined && ip !== link.ip;
      if (moved) link.ip = ip;
      if (this.snap.phase === 'reconnecting') this.leaveReconnecting(link);
      else if (moved) void this.resync(link, false);
    }
  }

  private enterReconnecting(link: Link): void {
    if (this.snap.phase === 'reconnecting') return;
    const { clock } = this.deps;
    this.safely('save', () => this.savePlace());
    this.setProgress(this.positionNow(), this.prog.durationMs, false);
    if (this.photo) this.photo = pausePhoto(this.photo, clock.mono());
    this.photoHandle = this.clear(this.photoHandle);
    this.forgiveNetworkFailure();
    this.set({ phase: 'reconnecting' });
    link.silentAt = clock.now();
    link.reconnectTimer = clock.setTimeout(() => {
      if (!link.closed) this.end('lost');
    }, LOST_MS);
  }

  private leaveReconnecting(link: Link): void {
    if (!link.wifiUp || link.session.getState().connection !== 'connected') return;
    this.deps.clock.clearTimeout(link.reconnectTimer);
    link.reconnectTimer = null;
    const silent = link.silentAt === null ? 0 : this.deps.clock.now() - link.silentAt;
    link.silentAt = null;
    // Gone longer than a dropout: E-04, and only "Reconnect" sends anything again. In the background the timer above does
    // not run, and the TV may come back hours later: it showed the photo of then, unasked (A13 and Kodi, 18/12 09:39).
    if (silent > LOST_MS) return this.end('lost');
    this.set({ phase: 'connected' });
    void this.resync(link, true);
  }

  /**
   * The phone may have another address: the server then starts again and every link it gave out is dead, so the file is
   * sent again from the same place. `back` = after a broken connection, when the TV may also have dropped the film.
   */
  private async resync(link: Link, back: boolean): Promise<void> {
    if (link.baseUrl === null && !back) return; // AirPlay reads the file itself
    let moved = false;
    if (link.baseUrl !== null) {
      const retry = link.serverDue;
      link.serverDue = false;
      try {
        const { baseUrl } = await this.deps.server.start();
        moved = baseUrl !== link.baseUrl;
        link.baseUrl = baseUrl;
      } catch (e) {
        link.serverDue = true; // no address yet: `tick` asks again
        if (!retry) this.deps.onError?.('server', e);
      }
    }
    if (link.closed) return;
    if (moved) this.forgiveNetworkFailure();
    const order = this.order;
    const unsent = link.want.load !== null;
    const isPhoto = order?.entry.item.kind === 'photo';
    // A photo the TV has read stays up and its time goes on.
    if (moved && order && !unsent && !(isPhoto && order.shown)) order.reload = true;
    if (this.snap.phase !== 'connected') return;
    if (order && !unsent && !['failed', 'stopped', 'finished'].includes(this.snap.status)) {
      const s = link.session.getState();
      const dropped = back && order.accepted && !isPhoto && (s.player === 'idle' || s.player === 'failed');
      if (order.reload || dropped) {
        this.startLoad(order.entry, isPhoto ? 0 : this.placeNow(), { check: order.check, paused: order.paused });
        return;
      }
      if (!back) return;
      const now = this.deps.clock.mono();
      order.movedAt = order.fetchAt = now;
      if (this.photo && !order.paused) {
        this.photo = resumePhoto(this.photo, now);
        this.armPhoto();
      }
      if (order.accepted) {
        this.onPlayer(link, order, s);
        this.checkShown(link, order);
      }
    }
    void this.pump(link);
  }

  /** An item that failed a moment ago because the TV could not reach us any more: not the file's fault, send it again. */
  private forgiveNetworkFailure(): void {
    const { order } = this;
    const { problem, status } = this.snap;
    if (!order || status !== 'failed' || this.deps.clock.mono() - order.failedAt > NETWORK_BLAME_MS) return;
    if (problem?.reason !== 'fetchFailed' && problem?.reason !== 'timeout' && problem?.reason !== 'unreachable') return;
    this.skipHandle = this.clear(this.skipHandle);
    this.failures = Math.max(0, this.failures - 1);
    order.reload = true;
    this.set({ status: 'loading', problem: null });
  }

  // ---------------------------------------------------------------- once a second

  private startTicking(): void {
    if (this.tickHandle !== null) return;
    const step = () => {
      this.tickHandle = this.link ? this.deps.clock.setTimeout(step, TICK_MS) : null;
      if (this.link) this.tick(this.link);
    };
    this.tickedAt = this.deps.clock.mono();
    this.tickHandle = this.deps.clock.setTimeout(step, TICK_MS);
  }

  private endBySleep(): void {
    this.end('user');
    this.set({ notice: 'sleepEnded' });
  }
  /** The toast was shown. */
  clearNotice(): void {
    this.set({ notice: null });
  }

  /** Sleep timer over (perhaps long ago, while timers were stopped): stop before anything else is sent. */
  private endIfSleepDue(): boolean {
    if (!this.link || !this.sleepTimer || !sleepExpired(this.sleepTimer, this.deps.clock.mono())) return false;
    this.endBySleep();
    return true;
  }

  private saveIfDue(): void {
    const now = this.deps.clock.mono();
    if (this.snap.phase !== 'connected' || this.snap.status !== 'playing' || !this.order?.accepted || now - this.savedAt < SAVE_EVERY_MS) return;
    this.savedAt = now;
    this.safely('save', () => this.savePlace());
  }

  private tick(link: Link): void {
    const now = this.deps.clock.mono();
    const frozen = now - this.tickedAt > FROZEN_MS;
    this.tickedAt = now;
    if (this.endIfSleepDue()) return;
    if (this.sleepTimer) this.showSleep();
    if (this.snap.phase !== 'connected') return;
    if (link.serverDue) void this.resync(link, false);
    const order = this.order;
    if (!order?.accepted) return;
    if (!order.active && order.entry.item.kind !== 'photo' && link.session.getState().player === 'finished') {
      this.onPlayer(link, order, link.session.getState());
      if (this.order !== order) return;
    }
    if (frozen) order.movedAt = order.fetchAt = now;
    else this.watch(link, order, now);
    this.saveIfDue();
  }

  /**
   * E-09: the TV says it plays, but the position stands still and it read nothing for 10 s, or it never asked for the
   * file. A TV still reading is filling its buffer, whatever its player says: many say "playing" meanwhile (a film
   * heavier than the Wi-Fi, A13 Q1-02).
   */
  private watch(link: Link, order: Order, now: number): void {
    if (this.snap.problem) return;
    const { status } = this.snap;
    const { item } = order.entry;
    if (item.kind === 'photo') {
      // Only whether the TV asked for the file: a photo has no position.
      if (!order.shown && now - order.fetchAt >= STALL_MS) this.stalled(order);
      return;
    }
    if (status !== 'playing' && status !== 'buffering' && status !== 'loading') return;
    const alive = Math.max(order.movedAt, order.fetchAt);
    if (now - alive >= STALL_MS) {
      const d = this.prog.durationMs;
      // Standing still at the very end: this TV does not say "finished".
      if (d && order.raw !== null && order.raw >= d - 1500) return this.onEnded(order);
      return this.stalled(order);
    }
    if (order.prepared?.url && !order.fetched && order.playedMs >= STALL_MS) this.stalled(order);
  }

  /** The film may still come, so nothing is skipped; a photo that never showed up would hold the slideshow for ever. */
  private stalled(order: Order): void {
    const { item } = order.entry;
    const photo = item.kind === 'photo';
    if (photo) this.failures++;
    const tooMany = this.failures >= MAX_FAILURES;
    const autoSkip = photo && !tooMany && nextIndex(this.snap.queue, 'skip') !== null;
    this.problem('E-09', { item, check: order.check ?? undefined, autoSkip, nextAtMono: this.skipTime(autoSkip), tooMany });
    if (tooMany) {
      this.failures = 0;
      this.set({ status: 'stopped' });
      this.stopTimers();
      this.stopMusic();
      this.stopPicture();
    } else if (autoSkip) {
      this.skipHandle = this.deps.clock.setTimeout(() => {
        this.skipHandle = null;
        if (!this.endIfSleepDue()) this.next();
      }, SKIP_AFTER_ERROR_MS);
    }
  }

  // ---------------------------------------------------------------- saving (§3.8b, §7)

  /** Position to come back to; a photo has none. */
  private placeNow(): number {
    if (!this.order) return this.placeMs;
    if (this.order.entry.item.kind === 'photo') return 0;
    return this.order.accepted ? this.positionNow() : this.placeMs;
  }

  private savePlace(): void {
    const order = this.order;
    this.store.savePlace(this.snap.queue, this.placeNow());
    if (!order?.accepted) return;
    const { db, clock } = this.deps;
    const { item } = order.entry;
    const durationMs = this.prog.durationMs;
    const positionMs = this.placeNow();
    const action = resumeAction(item, positionMs, durationMs);
    if (action === 'save') saveResume(db, item.key, { positionMs, durationMs: durationMs! }, clock.now());
    else if (action === 'clear') clearResume(db, item.key);
  }

  /** Before the current item makes room for another one, or casting stops. */
  private leaveItem(): void {
    if (this.order) this.safely('save', () => this.savePlace());
  }

  private saveQueueSoon(): void {
    this.saveHandle ??= this.deps.clock.setTimeout(() => this.flushQueue(), SAVE_QUEUE_DELAY_MS);
  }
  private flushQueue(): void {
    this.saveHandle = this.clear(this.saveHandle);
    this.safely('save queue', () => this.store.save(this.snap.queue, this.placeNow()));
  }

  // ---------------------------------------------------------------- playing

  /** The big button. `needsTv`: open S-10, it plays once connected. */
  play(): 'started' | 'needsTv' {
    const q = this.snap.queue;
    const entry = currentEntry(q);
    if (!entry) return 'started';
    const link = this.link;
    if (!link) {
      this.continueWith = { startMs: this.placeMs, paused: false };
      this.set({ waitingForTv: true });
      return 'needsTv';
    }
    const order = this.order;
    if (order && this.snap.status === 'failed') this.tryAgain();
    else if (!order || this.snap.status === 'stopped') {
      if (this.snap.status === 'finished') this.changeItem(0);
      this.failures = 0;
      this.startLoad(currentEntry(this.snap.queue)!, this.placeMs);
    } else this.setPaused(link, order, false);
    return 'started';
  }

  pause(): void {
    if (this.link && this.order && this.snap.status !== 'failed' && this.snap.status !== 'stopped') this.setPaused(this.link, this.order, true);
  }

  togglePlay(): 'started' | 'needsTv' {
    if (this.order && !this.order.paused && ['playing', 'buffering', 'loading'].includes(this.snap.status)) {
      this.pause();
      return 'started';
    }
    return this.play();
  }

  private setPaused(link: Link, order: Order, paused: boolean): void {
    if (order.paused === paused) return;
    const now = this.deps.clock.mono();
    order.paused = paused;
    order.movedAt = now;
    if (order.entry.item.kind === 'photo') {
      // Nothing to pause on the TV: the phone stops counting.
      if (this.photo) {
        this.photo = paused ? pausePhoto(this.photo, now) : resumePhoto(this.photo, now);
        this.armPhoto();
      }
      if (order.shown) this.set({ status: paused ? 'paused' : 'playing' });
      return this.syncMusic();
    }
    if (!order.accepted) return; // sent with the item
    link.want.paused = paused;
    this.setProgress(this.positionNow(), this.prog.durationMs, !paused);
    this.set({ status: paused ? 'paused' : 'playing' });
    if (paused) this.safely('save', () => this.savePlace());
    void this.pump(link);
  }

  /** Next, "Skip". false = there is none. */
  next(): boolean {
    const at = nextIndex(this.snap.queue, 'skip');
    if (at === null) {
      // Manual: the last photo stays until Next, which ends the slideshow as the time would.
      if (!this.manualPhotoUp() || !this.order) return false;
      this.onEnded(this.order);
      return true;
    }
    this.goToIndex(at);
    return true;
  }

  /** A photo of a slideshow on Manual is up: Next is the only way on, even from the last one. */
  private manualPhotoUp(): boolean {
    return !!this.photo && isManual(this.photo) && this.order?.entry.item.kind === 'photo' && this.snap.queue.entries.length > 1;
  }

  previous(): void {
    const step = previousStep(this.snap.queue, this.order ? this.placeNow() : 0);
    if (!step.restart) return this.goToIndex(step.index);
    const order = this.order;
    const entry = currentEntry(this.snap.queue);
    if (!entry) return;
    this.placeMs = 0;
    if (!this.link || !order) return this.setProgress(0, this.prog.durationMs, false);
    if (entry.item.kind === 'photo' && this.photo) {
      this.photo = startPhoto(this.snap.photoSeconds, this.deps.clock.mono());
      if (order.paused) this.photo = pausePhoto(this.photo, this.deps.clock.mono());
      return this.armPhoto();
    }
    if (order.accepted && this.link.session.capabilities.seek && this.snap.status !== 'failed') this.seek(0);
    else this.startLoad(entry, 0, { paused: order.paused });
  }

  private goToIndex(at: number): void {
    const last = this.order;
    const same = at === this.snap.queue.index;
    this.changeItem(at);
    const entry = currentEntry(this.snap.queue);
    if (!entry) return;
    if (!this.link) {
      this.placeMs = 0;
      return this.setProgress(0, entry.item.durationMs, false);
    }
    if (same) this.leaveItem();
    // Swiping through photos during a pause keeps the pause; a video starts.
    this.startLoad(entry, 0, { paused: !!last?.paused && last.entry.item.kind === 'photo' && entry.item.kind === 'photo' });
    this.syncMusic();
  }

  /** E-06, E-09 "Try again": same item, same place. */
  tryAgain(): void {
    const entry = currentEntry(this.snap.queue);
    if (!entry || !this.link) return;
    this.failures = 0;
    this.startLoad(entry, this.placeNow());
  }

  /** false = "This TV doesn't support seeking for this file." */
  seek(positionMs: number): boolean {
    const { link, order } = this;
    if (!link || !order || order.entry.item.kind === 'photo' || !link.session.capabilities.seek) return false;
    const d = this.prog.durationMs;
    const target = Math.round(clamp(positionMs, 0, d ? Math.max(0, d - 500) : Infinity));
    if (!order.accepted) {
      // Not on the TV yet: send it again from there.
      if (this.snap.status === 'loading') this.startLoad(order.entry, target, { check: order.check, paused: order.paused });
      return true;
    }
    if (this.snap.status === 'failed') return false;
    link.want.seek = target;
    order.raw = null;
    order.movedAt = this.deps.clock.mono();
    this.setProgress(target, d, this.snap.status === 'playing');
    this.hostKey = '';
    this.syncHost();
    void this.pump(link);
    return true;
  }
  /** "−10 s" / "+10 s": taps add up. */
  seekBy(deltaMs: number): boolean {
    return this.seek(this.positionNow() + deltaMs);
  }

  // ---------------------------------------------------------------- volume

  setVolume(volume: number): void {
    const link = this.link;
    if (!link?.session.capabilities.volume) return;
    const v = clamp(volume, 0, 1);
    link.volume.want = v;
    this.set({ volume: v });
    void this.pumpVolume(link);
  }
  /** Volume buttons: 5 % a step (§3.8). Until the TV told its volume there is nothing to add to. */
  volumeStep(direction: 1 | -1): void {
    if (this.snap.volume === undefined) return;
    this.set({ volumeKeys: this.snap.volumeKeys + 1 });
    this.setVolume(Math.round((this.snap.volume + direction * VOLUME_STEP) * 100) / 100);
  }
  setMuted(muted: boolean): void {
    const link = this.link;
    if (!link?.session.capabilities.volume) return;
    link.volume.muted = muted;
    this.set({ muted });
    void this.pumpVolume(link);
  }
  private async pumpVolume(link: Link): Promise<void> {
    const lane = link.volume;
    if (lane.busy) return;
    lane.busy = true;
    while (!link.closed && (lane.want !== null || lane.muted !== null)) {
      const { want, muted } = lane;
      if (want !== null) {
        lane.want = null;
        await this.command('volume', link.session.setVolume(want));
      } else if (muted !== null) {
        lane.muted = null;
        await this.command('mute', link.session.setMuted(muted));
      }
    }
    lane.busy = false;
    lane.echoUntil = this.deps.clock.mono() + ECHO_MS;
  }

  // ---------------------------------------------------------------- queue (S-13)

  private setQueue(queue: Queue): void {
    if (queue === this.snap.queue) return;
    this.set({ queue });
    this.saveQueueSoon();
  }

  /** "Play next". Nothing starts by itself; with "Queue finished", Play goes on with the new items. */
  playNext(items: readonly MediaItem[]): Omit<Added, 'queue'> {
    return this.add(playNext(this.snap.queue, items));
  }
  addToQueue(items: readonly MediaItem[]): Omit<Added, 'queue'> {
    return this.add(addToQueue(this.snap.queue, items));
  }
  private add(r: Added): Omit<Added, 'queue'> {
    const finished = this.snap.status === 'finished' && r.added > 0;
    this.setQueue(finished ? goTo(r.queue, Math.min(this.snap.queue.entries.length ? this.snap.queue.index + 1 : 0, r.queue.entries.length - 1)) : r.queue);
    if (finished) this.set({ status: 'idle' });
    return { added: r.added, dropped: r.dropped, fit: r.fit };
  }

  /** Returns what `undoRemove` needs. Removing the current item plays the one after it. */
  removeFromQueue(id: number): Removed | null {
    const r = removeEntry(this.snap.queue, id);
    if (!r.entry) return null;
    if (!r.wasCurrent) {
      this.setQueue(r.queue);
      return r;
    }
    this.leaveItem();
    const playing = this.isCasting();
    this.order?.abort.abort();
    const paused = !!this.order?.paused;
    this.placeMs = 0;
    this.setQueue(r.queue);
    const entry = currentEntry(r.queue);
    if (!playing || !this.link) this.setProgress(0, entry?.item.durationMs, false);
    else if (r.ended) this.finishQueue();
    else this.startLoad(entry!, 0, { paused });
    if (!entry) this.set({ status: 'idle' });
    this.syncMusic();
    return r;
  }
  undoRemove(removed: Removed): void {
    if (removed.entry) this.setQueue(restoreEntry(this.snap.queue, removed.entry));
  }
  moveInQueue(id: number, toIndex: number): void {
    this.setQueue(moveEntry(this.snap.queue, id, toIndex));
  }
  /** "Clear" (after asking): the TV stops too. */
  clearQueue(): void {
    this.leaveItem();
    this.dropProposal();
    this.order?.abort.abort();
    this.order = null;
    this.stopTimers();
    this.stopMusic();
    this.placeMs = 0;
    this.setProgress(0, undefined, false);
    this.setQueue({ ...this.snap.queue, entries: [], index: 0 });
    this.set({ status: 'idle', problem: null });
    this.stopPicture();
    if (this.hostOn) {
      this.hostOn = false;
      this.deps.host.stop().catch((e: unknown) => this.deps.onError?.('notification', e));
    }
  }
  cycleRepeat(): void {
    this.setRepeat(nextRepeat(this.snap.queue.repeat));
  }
  setRepeat(repeat: Repeat): void {
    this.setQueue(setRepeat(this.snap.queue, repeat));
  }
  setShuffle(on: boolean): void {
    this.setQueue(setShuffle(this.snap.queue, on, this.deps.random));
  }

  // ---------------------------------------------------------------- slideshow (S-15, S-16)

  /** "Start slideshow": the choices are remembered for the next one. */
  startSlideshow(items: readonly MediaItem[], o: { seconds: number; shuffle: boolean; repeat: boolean; music?: readonly MediaItem[]; startIndex?: number }): CastResult {
    this.safely('settings', () =>
      setSettings(this.deps.db, { photoSeconds: o.seconds as PhotoSeconds, slideshowShuffle: o.shuffle, slideshowRepeat: o.repeat }),
    );
    return this.cast(items, { startIndex: o.startIndex, shuffle: o.shuffle, repeat: o.repeat ? 'all' : 'off', slideshow: { seconds: o.seconds, music: o.music } });
  }
  /** "Speed": this session only. */
  setPhotoSeconds(seconds: number): void {
    this.set({ photoSeconds: seconds });
    if (!this.photo) return;
    const now = this.deps.clock.mono();
    // Off Manual: the time starts now, not from when the photo came, which may be minutes ago.
    if (isManual(this.photo)) this.photo = this.photo.since === null ? { ...this.photo, shownMs: 0 } : { ...this.photo, shownMs: 0, since: now };
    this.photo = setPhotoSeconds(this.photo, seconds);
    this.armPhoto();
  }

  /** "Rotate": a quarter turn, remembered for this file. `notSupported` = "Only a web browser can rotate video." */
  rotate(): 'ok' | 'notSupported' {
    const entry = currentEntry(this.snap.queue);
    const { link, order } = this;
    if (!entry || !link || !order || entry.item.kind === 'audio') return 'notSupported';
    if (entry.item.kind === 'video' && !link.session.capabilities.rotateVideo) return 'notSupported';
    const degrees = ((getRotation(this.deps.db, entry.item.key) + 90) % 360) as Rotation;
    this.safely('rotation', () => setRotation(this.deps.db, entry.item.key, degrees));
    if (entry.item.kind === 'photo' || !link.session.setRotation) this.startLoad(entry, this.placeNow(), { check: order.check, paused: order.paused });
    else if (order.accepted) {
      link.want.rotation = degrees;
      void this.pump(link);
    }
    return 'ok';
  }

  // ---------------------------------------------------------------- subtitles (S-17)

  setCaption(caption: CaptionChoice): void {
    this.keepCaptionFor();
    this.set({ caption });
    this.resend();
  }
  /** ±60 s in steps of half a second. */
  setCaptionOffset(ms: number): void {
    this.keepCaptionFor();
    this.set({ captionOffsetMs: clamp(Math.round(ms / 500) * 500, -60_000, 60_000) });
    this.resend();
  }
  /** Chosen with nothing on the TV ("Queue finished", stopped): for the item on screen, which "Play again" loads. */
  private keepCaptionFor(): void {
    const id = (this.order?.entry ?? currentEntry(this.snap.queue))?.id ?? null;
    if (id !== this.captionFor) this.set({ caption: 'auto', captionOffsetMs: 0 });
    this.captionFor = id;
  }
  setSubtitleStyle(style: SubtitleStyle): void {
    this.safely('settings', () => setSettings(this.deps.db, { subtitleSize: style.size, subtitleBackground: style.background }));
    const link = this.link;
    if (!link || link.session.capabilities.subtitles !== 'styled') return;
    if (!link.session.setSubtitleStyle) return this.resend();
    link.want.style = style;
    void this.pump(link);
  }
  /** Same video, same place, with other subtitles. */
  private resend(): void {
    const order = this.order;
    if (order?.entry.item.kind === 'video' && this.isCasting()) this.startLoad(order.entry, this.placeNow(), { check: order.check, paused: order.paused });
  }

  // ---------------------------------------------------------------- sleep timer (S-14)

  private itemLeftMs(): number | null {
    const order = this.order;
    if (!order) return null;
    if (order.entry.item.kind === 'photo') return this.photo && !isManual(this.photo) ? photoLeftMs(this.photo, this.deps.clock.mono()) : null;
    return this.prog.durationMs ? Math.max(0, this.prog.durationMs - this.positionNow()) : null;
  }
  /** Minutes, "End of current item", or null = "Turn off". Needs a connected TV. */
  setSleep(choice: number | 'endOfItem' | null): void {
    const now = this.deps.clock.mono();
    this.sleepTimer = choice === null || !this.link ? null : choice === 'endOfItem' ? sleepAtEnd(this.itemLeftMs()) : sleepIn(choice, now);
    this.showSleep();
  }
  /** "Add 15 min". */
  addSleep(): void {
    if (!this.sleepTimer) return;
    this.sleepTimer = addSleep(this.sleepTimer, this.deps.clock.mono(), this.itemLeftMs());
    this.showSleep();
  }
  private showSleep(): void {
    const t = this.sleepTimer;
    if (!t) return this.set({ sleep: null });
    const left = this.sleepLeftMs();
    // A photo lasts seconds: "Stopping in 1 minute" would only flash.
    const photo = t.mode === 'endOfItem' && this.order?.entry.item.kind === 'photo';
    const next = { mode: t.mode, minutesLeft: left === null ? null : Math.ceil(left / 60_000), warning: !photo && sleepWarning(t, this.deps.clock.mono(), this.itemLeftMs()) };
    const old = this.snap.sleep;
    if (!old || old.mode !== next.mode || old.minutesLeft !== next.minutesLeft || old.warning !== next.warning) this.set({ sleep: next });
  }

  // ---------------------------------------------------------------- notification and lock screen (§3.8)

  private nowPlaying(): NowPlayingInfo | null {
    const item = currentEntry(this.snap.queue)?.item;
    if (!item) return null;
    const isPhoto = item.kind === 'photo';
    return {
      title: item.name, tvName: this.snap.tv?.name ?? this.snap.connectingTo ?? '', targetKind: this.snap.tv?.target.kind, artworkUri: item.thumbUri,
      playing: ['playing', 'loading', 'buffering'].includes(this.snap.status) && !this.order?.paused,
      positionMs: this.positionNow(), durationMs: isPhoto ? undefined : this.prog.durationMs,
      canSeek: !isPhoto && !!this.snap.tv?.capabilities.seek, hasPrevious: true, hasNext: hasNext(this.snap.queue),
    };
  }

  private syncHost(): void {
    if (!this.hostOn) return;
    const info = this.nowPlaying();
    if (!info) return;
    const key = `${info.title}|${info.tvName}|${info.targetKind}|${info.artworkUri}|${info.playing}|${info.durationMs}|${info.canSeek}|${info.hasNext}`;
    if (key === this.hostKey) return;
    this.hostKey = key;
    this.safely('notification', () => this.deps.host.update(info));
  }

  private onHostCommand(c: MediaCommand): void {
    switch (c.type) {
      case 'play': this.play(); break;
      case 'pause': this.pause(); break;
      case 'next': this.next(); break;
      case 'previous': this.previous(); break;
      case 'seek': this.seek(c.positionMs); break;
      case 'stop': void this.stopCasting(); break;
    }
  }

  // ---------------------------------------------------------------- helpers

  /** The promise, or a `timeout` TargetError after `ms`. A late failure is not an unhandled rejection. */
  private within<T>(promise: Promise<T>, ms: number): Promise<T> {
    const { clock } = this.deps;
    return new Promise<T>((resolve, reject) => {
      const h = clock.setTimeout(() => reject(new TargetError('timeout')), ms);
      promise.then(
        (v) => {
          clock.clearTimeout(h);
          resolve(v);
        },
        (e: unknown) => {
          clock.clearTimeout(h);
          reject(e);
        },
      );
    });
  }
}
