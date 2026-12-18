/** A clock, a TV, a server and the rest, all fake: the controller runs against them in Jest (no timers of the real clock). */
import { makeTestDb } from '@/db/testing/testDb';
import type { AppDb } from '@/db/types';
import type { FormatCheck, MediaItem, MediaKind } from '@/media/types';
import type { WifiState } from '@/net/types';
import type { LastExit, MediaCommand, NowPlayingInfo, PlaybackHost } from '@/playback/types';
import { seeded } from '@/queue/testing';
import type { FetchEvent, FileServer, ServerInfo } from '@/server/types';
import {
  TargetError, type Availability, type LoadRequest, type TargetCapabilities, type TargetDevice, type TargetKind, type TargetProvider, type TargetSession,
  type TargetState,
} from '@/targets/types';

import { CastController } from '../castController';
import type { Clock, MediaPreparer, MusicPlayer, MusicState, PreparedMedia, PrepareRequest } from '../ports';

/** Lets every settled promise run its continuations. */
export const flush = () => new Promise<void>((r) => setImmediate(r));

export class FakeClock implements Clock {
  private t = 0;
  private wall = Date.UTC(2026, 11, 15, 12);
  private seq = 0;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  now = () => this.wall;
  mono = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    // As in Hermes and Node: a wait past 2^31 − 1 ms (Infinity too) fires at once.
    const wait = ms > 2_147_483_647 ? 1 : Math.max(0, ms || 0);
    this.timers.set(++this.seq, { at: this.t + wait, fn });
    return this.seq;
  };
  clearTimeout = (h: unknown) => void this.timers.delete(h as number);
  /** The user changes the phone's date. */
  setBack(ms: number) {
    this.wall -= ms;
  }
  /** App in the background: time goes by, no timer fires. The next `advance` fires all that are overdue, at once. */
  freeze(ms: number) {
    this.t += ms;
    this.wall += ms;
  }
  get waiting() {
    return this.timers.size;
  }
  async advance(ms: number) {
    const end = this.t + ms;
    await flush();
    for (;;) {
      const next = [...this.timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.timers.delete(next[0]);
      this.wall += Math.max(0, next[1].at - this.t);
      this.t = Math.max(this.t, next[1].at);
      next[1].fn();
      await flush();
    }
    this.wall += end - this.t;
    this.t = end;
    await flush();
  }
}

const ALL: TargetCapabilities = { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'styled', rotateVideo: false };

/** What a file does on this TV. */
/** `kodiPhoto`: draws the photo outside its player, which stays "loading" at 0; reads the file but not in one piece. */
export type Behaviour = 'ok' | 'unsupported' | 'black' | 'neverReads' | 'failsLater' | 'kodiPhoto';

export class FakeSession implements TargetSession {
  readonly capabilities: TargetCapabilities;
  state: TargetState;
  /** `load:a`, `pause`, `seek:5000`…, in the order they arrived. */
  readonly log: string[] = [];
  readonly loads: LoadRequest[] = [];
  /** More than one playback command at the same time: must stay false. */
  overlapped = false;
  ended = false;
  endNever = false;
  private active = 0;
  private readonly subs = new Set<(s: TargetState) => void>();
  private playing: LoadRequest | null = null;
  private ticking: unknown = null;

  constructor(
    readonly device: TargetDevice,
    private readonly tv: FakeProvider,
    private readonly w: World,
    caps: Partial<TargetCapabilities>,
  ) {
    this.capabilities = { ...ALL, ...caps };
    this.state = { connection: 'connected', player: 'idle', positionMs: 0, at: w.clock.now(), volume: 0.4, muted: false };
  }

  getState = () => this.state;
  subscribe(l: (s: TargetState) => void) {
    this.subs.add(l);
    return () => this.subs.delete(l);
  }
  emit(patch: Partial<TargetState>) {
    this.state = { ...this.state, at: this.w.clock.now(), ...patch };
    for (const l of [...this.subs]) l(this.state);
  }

  private async command(name: string, ms: number, done: () => void) {
    if (this.ended) throw new TargetError('unreachable', 'used after end');
    this.log.push(name);
    if (++this.active > 1) this.overlapped = true;
    try {
      await new Promise<void>((r) => this.w.clock.setTimeout(r, ms));
      if (!this.ended) done();
    } finally {
      this.active--;
    }
  }

  async load(q: LoadRequest) {
    this.loads.push(q);
    const what = this.tv.behaviour(q.item);
    this.emit({ player: 'loading', positionMs: q.startMs, durationMs: q.durationMs });
    await this.command(`load:${q.item.name}`, this.tv.loadMs, () => undefined);
    if (this.state.connection === 'reconnecting') throw new TargetError('unreachable');
    if (what === 'unsupported') throw new TargetError('unsupported');
    this.playing = q;
    if (what === 'kodiPhoto') {
      if (q.url) this.w.server.read(q.url, false);
      // As the DLNA session does when the player never leaves TRANSITIONING.
      this.w.clock.setTimeout(() => this.playing === q && !this.ended && this.emit({ player: 'failed', error: 'timeout' }), 30_000);
      return this.tick();
    }
    if (what !== 'neverReads' && q.url) this.w.server.read(q.url);
    this.emit({ player: 'playing', positionMs: q.startMs, durationMs: q.durationMs });
    this.tick();
  }
  /** Once a second, like the contract says. */
  private tick() {
    this.w.clock.clearTimeout(this.ticking);
    this.ticking = this.w.clock.setTimeout(() => {
      const q = this.playing;
      if (this.ended || !q) return;
      if (this.state.player === 'playing' && q.item.kind !== 'photo' && this.state.connection === 'connected') {
        const what = this.tv.behaviour(q.item);
        const positionMs = what === 'black' ? this.state.positionMs : this.state.positionMs + 1000;
        if (what === 'failsLater' && positionMs >= q.startMs + 2000) this.emit({ player: 'failed', error: 'unsupported' });
        else if (q.durationMs && positionMs >= q.durationMs) this.emit({ player: 'finished', positionMs: q.durationMs });
        else this.emit({ positionMs });
      }
      this.tick();
    }, 1000);
  }
  play = () => this.command('play', 50, () => this.emit({ player: 'playing' }));
  pause = () => this.command('pause', 50, () => this.emit({ player: 'paused' }));
  seek = (ms: number) => this.command(`seek:${ms}`, 50, () => this.emit({ positionMs: ms }));
  stop = () =>
    this.command('stop', 50, () => {
      this.playing = null;
      this.emit({ player: 'idle', positionMs: 0 });
    });
  volumes: number[] = [];
  async setVolume(v: number) {
    this.volumes.push(v);
    await new Promise<void>((r) => this.w.clock.setTimeout(r, 100));
    this.emit({ volume: v });
  }
  async setMuted(muted: boolean) {
    this.emit({ muted });
  }
  async end() {
    this.ended = true;
    this.w.clock.clearTimeout(this.ticking);
    if (this.endNever) await new Promise(() => undefined);
  }
}

export class FakeProvider implements TargetProvider {
  ready: Availability = 'ready';
  connectMs = 200;
  loadMs = 300;
  connectTimeoutMs?: number | null;
  refuses = false;
  /** Does not listen to `signal`: the session arrives after "Cancel". */
  ignoresAbort = false;
  readonly sessions: FakeSession[] = [];
  readonly behaviours = new Map<string, Behaviour>();
  constructor(
    readonly kind: TargetKind,
    private readonly w: World,
    private readonly caps: Partial<TargetCapabilities> = {},
  ) {}
  behaviour = (item: MediaItem): Behaviour => this.behaviours.get(item.name) ?? 'ok';
  availability = async () => this.ready;
  async discover() {}
  async connect(device: TargetDevice, signal: AbortSignal): Promise<TargetSession> {
    await new Promise<void>((resolve, reject) => {
      const timer = this.w.clock.setTimeout(resolve, this.connectMs);
      if (this.ignoresAbort) return;
      signal.addEventListener('abort', () => {
        this.w.clock.clearTimeout(timer);
        reject(new TargetError('unknown', 'aborted'));
      });
    });
    if (this.refuses) throw new TargetError('refused');
    const s = new FakeSession(device, this, this.w, this.caps);
    this.sessions.push(s);
    return s;
  }
}

export class FakeServer implements FileServer {
  running: ServerInfo | null = null;
  ip = '192.168.1.20';
  noWifi = false;
  stops = 0;
  private n = 0;
  readonly files = new Set<string>();
  private readonly subs = new Set<(e: FetchEvent) => void>();
  constructor(private readonly w: World) {}
  async start() {
    if (this.noWifi) throw new Error('noWifi');
    if (this.running?.ip !== this.ip) this.running = { ip: this.ip, port: 8735, baseUrl: `http://${this.ip}:8735/t${++this.n}` };
    return this.running;
  }
  info = () => this.running;
  publish(f: { fileName: string }) {
    const url = `${this.running!.baseUrl}/${++this.n}/${f.fileName}`;
    this.files.add(url);
    return url;
  }
  unpublish = (url: string) => void this.files.delete(url);
  onFetch(l: (e: FetchEvent) => void) {
    this.subs.add(l);
    return () => this.subs.delete(l);
  }
  /** The TV reads the whole file. */
  /** `done: false` = the TV hung up half way, or reads in pieces and has not had the end yet. */
  read(url: string, done = true) {
    for (const l of [...this.subs]) l({ url, bytesSent: 1000, at: this.w.clock.now(), done });
  }
  openPage = () => {
    throw new Error('not used');
  };
  async stop() {
    this.stops++;
    this.running = null;
    this.files.clear();
  }
}

export class FakeMedia implements MediaPreparer {
  readonly requests: PrepareRequest[] = [];
  readonly checks = new Map<string, FormatCheck>();
  readonly errors = new Map<string, Error>();
  prepareMs = 20;
  constructor(private readonly w: World) {}
  async check(item: MediaItem): Promise<FormatCheck> {
    return this.checks.get(item.name) ?? { verdict: 'good', reasons: [], formatKey: `mp4/h264/aac`, profile: null };
  }
  async prepare(r: PrepareRequest): Promise<PreparedMedia> {
    this.requests.push(r);
    await new Promise<void>((done) => this.w.clock.setTimeout(done, this.prepareMs));
    const e = this.errors.get(r.item.name);
    if (e) throw e;
    const url = r.targetKind === 'airplay' ? '' : this.w.server.publish({ fileName: r.item.name });
    return { url, mime: 'x/y', release: () => this.w.server.unpublish(url) };
  }
}

export class FakeHost implements PlaybackHost {
  on = false;
  info: NowPlayingInfo | null = null;
  starts = 0;
  keys: ((d: 1 | -1) => void) | null = null;
  send: (c: MediaCommand) => void = () => undefined;
  async start(i: NowPlayingInfo) {
    this.on = true;
    this.starts++;
    this.info = i;
  }
  update = (i: NowPlayingInfo) => void (this.info = i);
  async stop() {
    this.on = false;
  }
  onCommand(l: (c: MediaCommand) => void) {
    this.send = l;
    return () => (this.send = () => undefined);
  }
  exit: LastExit | null = null;
  lastExit = () => this.exit;
  captureVolumeKeys(l: (d: 1 | -1) => void) {
    this.keys = l;
    return () => (this.keys = null);
  }
}

export class FakeMusic implements MusicPlayer {
  readonly log: string[] = [];
  start = (t: readonly MediaItem[]) => void this.log.push(`start:${t.length}`);
  pause = () => void this.log.push('pause');
  resume = () => void this.log.push('resume');
  stop = () => void this.log.push('stop');
  setVolume() {}
  getState = (): MusicState => ({ item: null, playing: false, volume: 1 });
  subscribe = () => () => undefined;
  private keys: (() => void) | null = null;
  onKeys = (k: () => void) => ((this.keys = k), () => void (this.keys = null));
  /** A headset's Play / Pause reached the music's own session. */
  press = () => this.keys?.();
}

export class FakeNetwork {
  state: WifiState = { connected: true, ip: '192.168.1.20', networkId: 'home' };
  private readonly subs = new Set<(s: WifiState) => void>();
  wifi = async () => this.state;
  onWifiChange(l: (s: WifiState) => void) {
    this.subs.add(l);
    return () => this.subs.delete(l);
  }
  change(s: WifiState) {
    this.state = s;
    for (const l of [...this.subs]) l(s);
  }
}

export const LIVING: TargetDevice = { id: 'cast-1', kind: 'cast', name: 'Living Room TV', ip: '192.168.1.40' };
export const BEDROOM: TargetDevice = { id: 'uuid:2', kind: 'dlna', name: 'Bedroom Samsung', ip: '192.168.1.41' };
export const APPLE: TargetDevice = { id: 'airplay', kind: 'airplay', name: 'Apple TV' };

/** Everything a test touches, around one controller. */
export class World {
  readonly clock = new FakeClock();
  readonly server = new FakeServer(this);
  readonly media = new FakeMedia(this);
  readonly host = new FakeHost();
  readonly music = new FakeMusic();
  readonly network = new FakeNetwork();
  readonly cast = new FakeProvider('cast', this);
  readonly dlna = new FakeProvider('dlna', this);
  readonly airplay = new FakeProvider('airplay', this, { photo: false, volume: false });
  readonly errors: string[] = [];
  readonly c: CastController;

  constructor(readonly db: AppDb = makeTestDb()) {
    this.c = new CastController({
      db, clock: this.clock, random: seeded(3), server: this.server, host: this.host, media: this.media, music: this.music, network: this.network,
      providers: { cast: this.cast, dlna: this.dlna, airplay: this.airplay },
      onError: (where, e) => this.errors.push(`${where}: ${e instanceof Error ? e.message : String(e)}`),
    });
  }

  get s() {
    return this.c.getSnapshot();
  }
  /** Session on the TV now (the last one opened). */
  get tv(): FakeSession {
    const all = [...this.cast.sessions, ...this.dlna.sessions, ...this.airplay.sessions].filter((x) => !x.ended);
    return all[all.length - 1]!;
  }
  /** Name of the current item. */
  get now(): string | undefined {
    return this.s.queue.entries[this.s.queue.index]?.item.name;
  }
  wait = (ms: number) => this.clock.advance(ms);
  async connect(device: TargetDevice = LIVING, confirmed = false) {
    const r = this.c.connect([device], { confirmed });
    await this.wait(400);
    return r;
  }
}

const MIN = 60_000;
export function media(name: string, kind: MediaKind = 'video', durationMs = kind === 'photo' ? undefined : 40 * MIN): MediaItem {
  return { key: `library:${name}`, kind, source: 'library', uri: `content://${name}`, name, durationMs };
}
export const list = (names: string, kind?: MediaKind, durationMs?: number) => names.split(' ').map((n) => media(n, kind, durationMs));
