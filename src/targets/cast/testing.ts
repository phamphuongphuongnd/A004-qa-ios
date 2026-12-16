import type { WifiState } from '@/net/types';
import type { FetchEvent } from '@/server/types';

import type { CastSdk, SdkDevice, SdkLoad, SdkMediaError, SdkMediaStatus, SdkSessionEvent, SdkTextStyle } from './sdk';

export interface TvQuirks {
  /** The player needs the internet to start: without it the TV answers with an error, or never. */
  internet: boolean | 'hangs';
  startDelayMs: number;
  loadDelayMs: number;
  durationMs: number;
  /** Volume commands are accepted and ignored (fixed line-out, soundbar). */
  volumeFixed: boolean;
  /** Loading fails with this. `read` = the TV did read some of the file first. */
  failLoad: (SdkMediaError & { read?: boolean }) | null;
  /** The reason comes this long after the failure itself. */
  reasonDelayMs: number;
  screen: boolean;
}
const QUIRKS: TvQuirks = {
  internet: true,
  startDelayMs: 800,
  loadDelayMs: 300,
  durationMs: 60_000,
  volumeFixed: false,
  failLoad: null,
  reasonDelayMs: 0,
  screen: true,
};
type Media = SdkLoad & { state: SdkMediaStatus['player']; idle?: SdkMediaStatus['idleReason']; base: number; at: number };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const REPLACED = 'Cast media loading status code 2103';

/** The SDK and one TV behind it, with the habits read in react-native-google-cast 4.9.1 and the Default Media Receiver. */
export class FakeCast implements CastSdk {
  readonly quirks: TvQuirks;
  usableNow = true;
  /** In the SDK's list of devices. */
  listed = true;
  online = true;
  log: string[] = [];
  session: 'none' | 'starting' | 'up' | 'suspended' = 'none';
  media: Media | null = null;
  level = 0.4;
  muted = false;
  tracks: number[] = [];
  style: SdkTextStyle | null = null;
  discovering = false;
  wifiState: WifiState = { connected: true, ip: '192.168.1.20', networkId: 'home' };
  private readonly sessionListeners = new Set<(e: SdkSessionEvent) => void>();
  private readonly statusListeners = new Set<(s: SdkMediaStatus | null) => void>();
  private readonly deviceListeners = new Set<(d: SdkDevice[]) => void>();
  private readonly errorListeners = new Set<(e: SdkMediaError) => void>();
  private readonly wifiListeners = new Set<(w: WifiState) => void>();
  private readonly fetchListeners = new Set<(e: FetchEvent) => void>();
  private pendingLoad: ((e: Error) => void) | null = null;
  private starts = 0;

  constructor(quirks: Partial<TvQuirks> = {}) {
    this.quirks = { ...QUIRKS, ...quirks };
  }

  // ---- around the SDK
  readonly net = {
    wifi: async () => this.wifiState,
    localNetworkAllowed: async () => true,
    onWifiChange: (l: (w: WifiState) => void) => (this.wifiListeners.add(l), () => void this.wifiListeners.delete(l)),
  };
  readonly server = {
    onFetch: (l: (e: FetchEvent) => void) => (this.fetchListeners.add(l), () => void this.fetchListeners.delete(l)),
  };
  setWifi(w: WifiState) {
    this.wifiState = w;
    this.wifiListeners.forEach((l) => l(w));
  }
  emit(e: SdkSessionEvent) {
    [...this.sessionListeners].forEach((l) => l(e));
  }
  /** Listeners a session leaves behind when it is not cleaned up. */
  get listening() {
    return this.statusListeners.size + this.errorListeners.size + this.wifiListeners.size + this.fetchListeners.size;
  }

  // ---- what happens at the TV
  private position(): number {
    const m = this.media;
    if (!m) return 0;
    return Math.min(this.quirks.durationMs, m.base + (m.state === 'playing' ? Date.now() - m.at : 0));
  }
  status(): SdkMediaStatus | null {
    const m = this.media;
    if (!m) return null;
    return {
      player: m.state,
      idleReason: m.idle,
      positionMs: this.position(),
      durationMs: this.quirks.durationMs,
      loadId: m.loadId || undefined,
      hasMedia: true,
    };
  }
  tell() {
    const s = this.status();
    [...this.statusListeners].forEach((l) => l(s));
  }
  turn(state: SdkMediaStatus['player'], idle?: SdkMediaStatus['idleReason']) {
    if (!this.media) return;
    this.media = { ...this.media, base: this.position(), at: Date.now(), state, idle };
    this.tell();
  }
  private replacePending() {
    this.pendingLoad?.(new Error(REPLACED));
    this.pendingLoad = null;
  }
  /** Another phone plays something in the same receiver app. */
  otherPhone() {
    this.replacePending();
    this.media = {
      loadId: '',
      url: 'http://other/x.mp4',
      mime: 'video/mp4',
      startMs: 0,
      metadata: { type: 'movie', title: 'x' },
      state: 'playing',
      base: 0,
      at: Date.now(),
    };
    this.tell();
  }
  /** YouTube opens on the TV, or Home is pressed there. */
  otherApp() {
    this.media = null;
    this.session = 'none';
    this.emit({ type: 'ending' });
    this.emit({ type: 'ended' });
  }
  suspend() {
    this.session = 'suspended';
    this.emit({ type: 'suspended' });
  }
  resume() {
    this.session = 'up';
    this.emit({ type: 'resuming' });
    this.emit({ type: 'resumed' });
  }
  dropSession(error: string) {
    this.session = 'none';
    this.emit({ type: 'ended', error });
  }

  // ---- CastSdk
  usable = async () => this.usableNow;
  startDiscovery = async () => void (this.discovering = true);
  stopDiscovery = async () => void (this.discovering = false);
  private list(): SdkDevice[] {
    if (!this.listed) return [];
    return [{ id: 'tv1', name: 'Living Room TV', model: 'Chromecast', ip: '192.168.1.50', screen: this.quirks.screen, local: true }];
  }
  devices = async () => this.list();
  onDevices = (l: (d: SdkDevice[]) => void) => (this.deviceListeners.add(l), () => void this.deviceListeners.delete(l));
  appear() {
    this.listed = true;
    this.deviceListeners.forEach((l) => l(this.list()));
  }

  busy = async () => this.session !== 'none';
  async startSession(id: string) {
    if (!this.listed || id !== 'tv1') return false;
    this.log.push('start');
    this.session = 'starting';
    this.emit({ type: 'starting' });
    const turn = ++this.starts;
    if (this.quirks.internet === 'hangs' || !this.online) return true;
    setTimeout(() => {
      if (turn !== this.starts) return;
      this.session = this.quirks.internet ? 'up' : 'none';
      this.emit(this.quirks.internet ? { type: 'started' } : { type: 'startFailed', error: 'APPLICATION_NOT_FOUND' });
    }, this.quirks.startDelayMs);
    return true;
  }
  async endSession(stopReceiver: boolean) {
    this.log.push(`end:${stopReceiver}`);
    this.starts++;
    if (this.session === 'none') return;
    if (stopReceiver) this.media = null;
    setTimeout(() => {
      this.session = 'none';
      this.emit({ type: 'ended' });
    }, 100);
  }
  onSession = (l: (e: SdkSessionEvent) => void) => (this.sessionListeners.add(l), () => void this.sessionListeners.delete(l));
  connectedDevice = async () => (this.session === 'none' ? null : (this.list()[0] ?? null));

  volume = async () => ({ level: this.level, muted: this.muted });
  async setVolume(level: number) {
    this.log.push(`volume:${level}`);
    if (!this.quirks.volumeFixed) this.level = level;
  }
  async setMuted(muted: boolean) {
    this.muted = muted;
  }

  private async reach() {
    if (this.session !== 'up') throw new Error('No session');
    if (!this.online) {
      await wait(5_000);
      throw new Error('TIMEOUT');
    }
    await wait(10);
  }
  async load(r: SdkLoad) {
    this.log.push(`load:${r.url}`);
    this.replacePending();
    const replaced = new Promise<never>((_, reject) => (this.pendingLoad = reject));
    replaced.catch(() => {});
    await Promise.race([replaced, this.reach()]);
    if (this.media && this.media.state !== 'idle') this.turn('idle', 'interrupted');
    await Promise.race([replaced, wait(this.quirks.loadDelayMs)]);
    if (this.session !== 'up') throw new Error('No session');
    this.pendingLoad = null;
    const fail = this.quirks.failLoad;
    if (fail?.read ?? true) this.fetchListeners.forEach((l) => l({ url: r.url, bytesSent: 1000, at: 0, done: false }));
    this.media = { ...r, state: 'playing', base: r.startMs, at: Date.now() };
    if (fail) {
      const { read: _read, ...reason } = fail;
      const explain = () => this.errorListeners.forEach((l) => l(reason));
      if (this.quirks.reasonDelayMs) setTimeout(explain, this.quirks.reasonDelayMs);
      else explain();
      this.turn('idle', 'error');
      throw new Error('Cast media loading status code 2100');
    }
    this.tell();
  }
  async refresh() {
    await this.reach();
    const m = this.media;
    if (m?.state === 'playing' && m.metadata.type !== 'photo' && this.position() >= this.quirks.durationMs) this.turn('idle', 'finished');
    return this.status();
  }
  onStatus = (l: (s: SdkMediaStatus | null) => void) => (this.statusListeners.add(l), () => void this.statusListeners.delete(l));
  onMediaError = (l: (e: SdkMediaError) => void) => (this.errorListeners.add(l), () => void this.errorListeners.delete(l));
  async play() {
    await this.reach();
    this.turn('playing');
  }
  async pause() {
    await this.reach();
    this.turn('paused');
  }
  async seek(ms: number) {
    await this.reach();
    if (this.media) this.media = { ...this.media, base: ms, at: Date.now() };
    this.tell();
  }
  async stop() {
    this.log.push('stop');
    await this.reach();
    this.replacePending();
    this.turn('idle', 'cancelled');
    this.media = null;
  }
  async setTracks(ids: number[]) {
    await this.reach();
    this.tracks = ids;
  }
  async setTextStyle(style: SdkTextStyle) {
    await this.reach();
    this.style = style;
  }
}
