/**
 * The remote (product.md §3.11, S-23, S-24): which TV is in hand, finding and pairing one, coming back after the TV slept,
 * holding a key. No React and no database here: src/remotes/index.ts wires it, tests give it fakes. Never log text, codes
 * or secrets.
 */
import type { LanNetwork } from '@/net/types';

import { ALLOW_LIMIT_MS } from './shared';
import {
  RemoteError, type RemoteApp, type RemoteBrand, type RemoteConnection, type RemoteDevice, type RemoteErrorCode, type RemoteFeatures, type RemoteKey,
  type RemoteProvider, type SendTextResult,
} from './types';

/**
 * `connecting` also covers the first moments after a drop; `unreachable` = "Can't reach …", while it keeps trying by
 * itself; `needsPairing` = only S-24 helps (forgotten by the TV, or its certificate changed); `blocked` = a setting of the
 * TV keeps phones out (Roku: "Control by mobile apps"): the guide and "Try again", it does not go on trying by itself.
 */
export type RemoteStatus = 'none' | 'connecting' | 'connected' | 'unreachable' | 'needsPairing' | 'blocked';
export interface PairingState {
  device: RemoteDevice;
  /** `allow` = "Look at your TV and choose Allow."; `code` = as many boxes as `code` says; `checking` = code sent; `failed` = see `error`. */
  phase: 'connecting' | 'allow' | 'code' | 'checking' | 'failed';
  /** The boxes: 6 letters and digits (Android TV) or 4 digits (Fire TV). null until a code is asked for. */
  code: { length: number; digitsOnly: boolean } | null;
  /** "That code didn't match. Try again." */
  wrongCode: boolean;
  /** For "Waiting… 24 s". */
  endsAt: number | null;
  error: RemoteErrorCode | null;
}
export interface SearchState {
  running: boolean;
  found: readonly RemoteDevice[];
  /** The phone refuses local network access: S-10's own screen, not "no TVs". */
  blocked: boolean;
}
/** "Turn on TV". `waiting` = "Turning on…" until `endsAt`; `failed` = "The TV didn't turn on. Use its own remote." */
export interface WakeState {
  phase: 'waiting' | 'failed';
  endsAt: number;
}
export interface RemoteSnapshot {
  /** Row id in `devices` and the TV as last seen; null = S-23 empty. */
  current: { id: string; device: RemoteDevice } | null;
  status: RemoteStatus;
  /** null while not connected. */
  features: RemoteFeatures | null;
  /** The phone is not on Wi-Fi (E-01). */
  noWifi: boolean;
  /** "Turn on TV" is shown only then: the address to wake this TV is known. */
  canWake: boolean;
  /** null = not asked, or it did turn on. Look at it before `status`, which moves on meanwhile. */
  wake: WakeState | null;
  search: SearchState;
  pairing: PairingState | null;
}

export interface RemoteStore {
  get(id: string): RemoteDevice | null;
  /** Adds or updates the TV and gives its row id. */
  remember(device: RemoteDevice): string;
  forget(id: string): void;
  current(): string | null;
  setCurrent(id: string | null): void;
}
/** expo-secure-store. */
export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
export interface ManagerDeps {
  providers: readonly RemoteProvider[];
  net: LanNetwork;
  store: RemoteStore;
  secrets: SecretStore;
  wake(macs: string[], ip: string): Promise<void>;
  /** The addresses inside a secret, for waking; [] = none. */
  macsOf(secret: string): string[];
}

export const SEARCH_MS = 10_000;
/** Leaving the tab for a moment does not hang up. */
const LEAVE_MS = 3000;
const RETRY_MS = [1000, 2000, 4000, 8000, 10_000];
/** Attempt after which the TV is looked for again: the router may have given it another address. */
const LOOK_AGAIN = 2;
const LOOK_MS = 6000;
/** "Turning on…": how long, how often it is called, how often it is tried meanwhile. */
export const WAKE_MS = 20_000;
const WAKE_AGAIN_MS = 4000;
const WAKE_RETRY_MS = 1500;

/** Keys that repeat while held; the others act once. */
const REPEATING: ReadonlySet<RemoteKey> = new Set<RemoteKey>(['up', 'down', 'left', 'right', 'volumeUp', 'volumeDown']);
export const HOLD_DELAY_MS = 400;
export const HOLD_EVERY_MS = 120;
/** Taps a slow TV may still have in front of it; more than that is a pile, not an intention. */
const MAX_WAITING_TAPS = 3;

export const secretKey = (id: string): string => `remote.${id}`;

/** An address someone types in S-24: dotted, of a home network. Spaces around it are fine. */
export function homeIp(text: string): string | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text.trim());
  const b = m?.slice(1).map(Number);
  if (!b || b.some((n) => n > 255)) return null;
  const [a, c] = b as [number, number, number, number];
  const home = a === 10 || (a === 172 && c >= 16 && c <= 31) || (a === 192 && c === 168) || (a === 169 && c === 254);
  return home ? b.join('.') : null;
}

const codeOf = (e: unknown): RemoteErrorCode => (e instanceof RemoteError ? e.code : 'unknown');

export class RemoteManager {
  private snapshot: RemoteSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly deps: ManagerDeps;

  private connection: RemoteConnection | null = null;
  private secret: string | null = null;
  /** Ends the attempt that runs, its waiting and its retries. */
  private attempt: AbortController | null = null;
  private screens = 0;
  private active = true;
  private leaving: ReturnType<typeof setTimeout> | null = null;

  private searching: AbortController | null = null;
  private pairingEnd: AbortController | null = null;
  private giveCode: ((code: string) => void) | null = null;

  private hold = 0;
  private held: RemoteKey | null = null;
  private waitingTaps = 0;
  private stopWaking: (() => void) | null = null;
  private readonly stopWifi: () => void;

  constructor(deps: ManagerDeps) {
    this.deps = deps;
    const id = deps.store.current();
    const saved = id ? deps.store.get(id) : null;
    // A maker that was switched off (brands.ts): as if no TV was chosen.
    const device = saved && this.provider(saved.brand) ? saved : null;
    this.snapshot = {
      current: id && device ? { id, device } : null,
      status: id && device ? 'connecting' : 'none',
      features: null,
      noWifi: false,
      canWake: false,
      wake: null,
      search: { running: false, found: [], blocked: false },
      pairing: null,
    };
    let network: string | undefined;
    let heard = false;
    this.stopWifi = deps.net.onWifiChange((w) => {
      heard = true;
      // Connected without an id = the phone does not know yet which network it is: no reason to hang up.
      const moved = w.connected && network !== undefined && w.networkId !== undefined && w.networkId !== network;
      if (w.connected) network = w.networkId ?? network;
      if (!w.connected) {
        this.hangUp();
        this.stopSearch();
        this.set({ noWifi: true, status: this.snapshot.current && this.snapshot.status !== 'needsPairing' ? 'unreachable' : this.snapshot.status });
      } else if (this.snapshot.noWifi || moved) {
        this.set({ noWifi: false });
        this.hangUp();
        this.start();
      }
    });
    void deps.net.wifi().then((w) => {
      network ??= w.networkId;
      // An event that came meanwhile is newer.
      if (!w.connected && !heard) this.set({ noWifi: true });
    });
  }

  // ---------------------------------------------------------------- reading

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = (): RemoteSnapshot => this.snapshot;
  private set(more: Partial<RemoteSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...more };
    for (const l of [...this.listeners]) l();
  }

  // ---------------------------------------------------------------- connection

  /** While the Remote tab is in front; call the result when it leaves. The TV is only held then. */
  attach(): () => void {
    this.screens++;
    if (this.leaving) clearTimeout(this.leaving);
    this.leaving = null;
    this.start();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.screens--;
      this.holdEnd();
      if (this.screens === 0) {
        this.endWake();
        this.leaving = setTimeout(() => {
          this.leaving = null;
          this.hangUp();
        }, LEAVE_MS);
      }
    };
  }
  /** The app went to the background / came back. */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) this.start();
    else {
      this.holdEnd();
      this.hangUp();
    }
  }
  dispose(): void {
    this.stopWifi();
    if (this.leaving) clearTimeout(this.leaving);
    this.hangUp();
    this.stopSearch();
    this.cancelPairing();
    this.listeners.clear();
  }

  /** "Try again" on "Can't reach …". Also takes "The TV didn't turn on" away. */
  retry(): void {
    // "Turning on…" is trying already.
    if (this.snapshot.wake?.phase === 'waiting') return;
    if (this.snapshot.status === 'connected' || this.snapshot.status === 'needsPairing') return;
    this.hangUp();
    this.start();
  }

  /** Another TV from the list at the top of S-23. */
  select(id: string): void {
    const device = this.deps.store.get(id);
    if (!device || !this.provider(device.brand)) return;
    if (this.snapshot.current?.id === id && this.snapshot.status !== 'needsPairing') return;
    this.hangUp();
    this.secret = null;
    this.deps.store.setCurrent(id);
    this.set({ current: { id, device }, status: 'connecting', features: null, canWake: false });
    this.start();
  }

  /** "Forget": the TV's remote, and the secret with it. */
  async forget(id: string): Promise<void> {
    await this.forgetSecret(id);
    this.deps.store.forget(id);
  }
  /** For Settings → Saved TVs, which removes the whole row itself: call it before. */
  async forgetSecret(id: string): Promise<void> {
    if (this.snapshot.current?.id === id) {
      this.hangUp();
      this.secret = null;
      this.deps.store.setCurrent(null);
      this.set({ current: null, status: 'none', features: null, canWake: false });
    }
    await this.deps.secrets.remove(secretKey(id));
  }

  /** The TV gave a new token (RemoteDeps.onSecret). */
  keepSecret(device: RemoteDevice, secret: string): void {
    const current = this.snapshot.current;
    if (!current || current.device.id !== device.id || current.device.brand !== device.brand) return;
    this.secret = secret;
    this.set({ canWake: this.deps.macsOf(secret).length > 0 });
    void this.deps.secrets.set(secretKey(current.id), secret).catch(() => {});
  }

  private hangUp(): void {
    this.endWake();
    this.hold++;
    this.held = null;
    this.attempt?.abort();
    this.attempt = null;
    this.connection?.close();
    this.connection = null;
    if (this.snapshot.status === 'connected') this.set({ status: 'connecting', features: null });
  }

  private start(): void {
    const { current, status, noWifi } = this.snapshot;
    if (!current || this.attempt || this.connection || status === 'needsPairing' || noWifi) return;
    if (!this.screens || !this.active) return;
    const attempt = new AbortController();
    this.attempt = attempt;
    void this.run(current.id, current.device, attempt.signal).finally(() => {
      if (this.attempt === attempt) this.attempt = null;
    });
  }

  private async run(id: string, first: RemoteDevice, signal: AbortSignal): Promise<void> {
    let device = first;
    let silent = 0;
    this.secret ??= await this.deps.secrets.get(secretKey(id)).catch(() => null);
    if (signal.aborted) return;
    const provider = this.provider(device.brand);
    if (!this.secret || !provider) return this.set({ status: 'needsPairing' });
    this.set({ status: 'connecting', canWake: this.deps.macsOf(this.secret).length > 0 });
    for (let tries = 0; !signal.aborted; tries++) {
      try {
        const connection = await provider.connect(device, this.secret, signal);
        if (signal.aborted) return connection.close();
        return this.joined(connection);
      } catch (e) {
        if (signal.aborted) return;
        const code = codeOf(e);
        const waking = this.snapshot.wake?.phase === 'waiting';
        // Twice reached but not let in: it waits for an answer on its screen. Asking for ever would keep opening it.
        // A TV that is still starting is silent too, and that says nothing.
        silent = code === 'timeout' && device.brand !== 'androidtv' && !waking ? silent + 1 : 0;
        if (code === 'notPaired' || silent >= 2) {
          this.endWake();
          return this.set({ status: 'needsPairing' });
        }
        if (code === 'blocked') {
          this.endWake();
          return this.set({ status: 'blocked' });
        }
        this.set({ status: 'unreachable' });
      }
      await pause(this.snapshot.wake?.phase === 'waiting' ? WAKE_RETRY_MS : RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]!, signal);
      if (!signal.aborted && tries % 6 === LOOK_AGAIN) {
        const moved = await this.lookFor(provider, device, signal);
        if (moved && !signal.aborted) {
          device = moved;
          this.deps.store.remember(moved);
          this.set({ current: { id, device: moved } });
        }
      }
    }
  }

  private joined(connection: RemoteConnection): void {
    this.endWake();
    this.connection = connection;
    this.waitingTaps = 0;
    connection.subscribe((on) => {
      if (this.connection !== connection) return;
      if (on) return this.set({ features: connection.features });
      this.hold++;
      this.held = null;
      this.connection = null;
      this.set({ status: 'connecting', features: null });
      this.attempt = null;
      this.start();
    });
    this.set({ status: 'connected', features: connection.features });
  }

  /** The same TV at another address. */
  private async lookFor(provider: RemoteProvider, device: RemoteDevice, signal: AbortSignal): Promise<RemoteDevice | null> {
    const end = new AbortController();
    const stop = () => end.abort();
    signal.addEventListener('abort', stop);
    const timer = setTimeout(stop, LOOK_MS);
    let moved: RemoteDevice | null = null;
    try {
      await provider.discover((d) => {
        if (d.id !== device.id) return;
        if (d.ip !== device.ip) moved = { ...device, ip: d.ip };
        stop();
      }, end.signal);
    } catch {
      // No search on this phone: keep trying the known address.
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
    return moved;
  }
  private provider(brand: RemoteBrand): RemoteProvider | undefined {
    return this.deps.providers.find((p) => p.brand === brand);
  }

  // ---------------------------------------------------------------- finding and pairing (S-24)

  /** One round of 10 seconds, all makers together; calling it again starts over. */
  async search(): Promise<void> {
    this.stopSearch();
    const end = new AbortController();
    this.searching = end;
    this.set({ search: { running: true, found: [], blocked: false } });
    const allowed = await this.deps.net.localNetworkAllowed().catch(() => true);
    if (end.signal.aborted) return;
    if (!allowed) {
      this.searching = null;
      return this.set({ search: { running: false, found: [], blocked: true } });
    }
    const timer = setTimeout(() => end.abort(), SEARCH_MS);
    const add = (d: RemoteDevice) => {
      if (end.signal.aborted || this.searching !== end) return;
      const others = this.snapshot.search.found.filter((f) => f.brand !== d.brand || f.id !== d.id);
      const found = [...others, d].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.ip.localeCompare(b.ip));
      this.set({ search: { ...this.snapshot.search, found } });
    };
    // `async`: a maker that fails at once must not stop the others.
    await Promise.allSettled(this.deps.providers.map(async (p) => p.discover(add, end.signal)));
    clearTimeout(timer);
    if (this.searching !== end) return;
    this.searching = null;
    this.set({ search: { ...this.snapshot.search, running: false } });
  }
  stopSearch(): void {
    if (!this.searching) return;
    const end = this.searching;
    this.searching = null;
    end.abort();
    this.set({ search: { ...this.snapshot.search, running: false } });
  }

  /** "Pick the brand, then enter the TV's IP address." null = no TV of that maker answers there. */
  async findByIp(brand: RemoteBrand, text: string, signal: AbortSignal = new AbortController().signal): Promise<RemoteDevice | null> {
    const ip = homeIp(text);
    const provider = this.provider(brand);
    return ip && provider ? provider.probe(ip, signal) : null;
  }

  /**
   * Follow it in `snapshot.pairing`. Resolves with the row id once the TV is paired, kept and chosen; null = the user left,
   * or it failed (`phase: 'failed'`, "Try again" = the same call).
   */
  async pair(device: RemoteDevice): Promise<string | null> {
    this.cancelPairing();
    this.stopSearch();
    const provider = this.provider(device.brand);
    if (!provider) return null;
    const end = new AbortController();
    this.pairingEnd = end;
    const show = (more: Partial<PairingState>) => {
      if (this.pairingEnd !== end) return;
      const before = this.snapshot.pairing ?? { device, phase: 'connecting' as const, code: null, wrongCode: false, endsAt: null, error: null };
      this.set({ pairing: { ...before, ...more } });
    };
    this.set({ pairing: { device, phase: 'connecting', code: null, wrongCode: false, endsAt: null, error: null } });
    try {
      const secret = await provider.pair(
        device,
        {
          onPrompt: () => show({ phase: 'allow', endsAt: Date.now() + ALLOW_LIMIT_MS }),
          askCode: (wrong, code) => {
            show({ phase: 'code', code, wrongCode: wrong });
            return new Promise((resolve) => (this.giveCode = resolve));
          },
        },
        end.signal,
      );
      if (this.pairingEnd !== end) return null;
      const id = this.deps.store.remember(device);
      await this.deps.secrets.set(secretKey(id), secret);
      if (this.pairingEnd !== end) return null;
      this.pairingEnd = null;
      this.hangUp();
      this.secret = secret;
      this.deps.store.setCurrent(id);
      this.set({ pairing: null, current: { id, device }, status: 'connecting', features: null, canWake: this.deps.macsOf(secret).length > 0 });
      this.start();
      return id;
    } catch (e) {
      const error = codeOf(e);
      if (error === 'cancelled') {
        if (this.pairingEnd === end) this.cancelPairing();
      } else show({ phase: 'failed', error, endsAt: null });
      return null;
    } finally {
      this.giveCode = null;
    }
  }
  /** The code of S-24. */
  submitCode(code: string): void {
    const give = this.giveCode;
    if (!give || !this.snapshot.pairing) return;
    this.giveCode = null;
    this.set({ pairing: { ...this.snapshot.pairing, phase: 'checking', wrongCode: false } });
    give(code);
  }
  /** "Cancel", and when S-24 closes. */
  cancelPairing(): void {
    const end = this.pairingEnd;
    this.pairingEnd = null;
    this.giveCode = null;
    end?.abort();
    if (this.snapshot.pairing) this.set({ pairing: null });
  }

  // ---------------------------------------------------------------- using it (S-23)

  /** One tap. false = not sent (not connected, or the TV is still busy with the last ones). */
  async press(key: RemoteKey): Promise<boolean> {
    const c = this.connection;
    if (!c || !c.features.keys.has(key) || this.waitingTaps >= MAX_WAITING_TAPS) return false;
    this.waitingTaps++;
    try {
      await c.press(key);
      return true;
    } catch (e) {
      if (codeOf(e) === 'blocked' && this.connection === c) {
        this.hangUp();
        this.set({ status: 'blocked' });
      }
      // A lost link shows itself through `status`.
      return false;
    } finally {
      if (this.connection === c) this.waitingTaps--;
    }
  }

  /**
   * Finger down on a key: acts now, and for the arrows and the volume again and again until `holdEnd`. The next one leaves
   * only when the TV has taken the last, so a slow TV is never left with a pile to work through.
   */
  holdStart(key: RemoteKey): void {
    const mine = ++this.hold;
    this.held = key;
    void (async () => {
      let sent = await this.timed(key);
      if (!REPEATING.has(key)) return;
      await pause(HOLD_DELAY_MS - sent);
      while (this.hold === mine) {
        sent = await this.timed(key);
        if (this.hold !== mine || !this.connection) return;
        await pause(HOLD_EVERY_MS - sent);
      }
    })();
  }
  holdEnd(): void {
    this.hold++;
    this.held = null;
  }
  /** The key under the finger, for its pressed look. */
  get heldKey(): RemoteKey | null {
    return this.held;
  }
  private async timed(key: RemoteKey): Promise<number> {
    const from = Date.now();
    await this.press(key);
    return Date.now() - from;
  }

  /** "Send". Not kept, not logged. Throws RemoteError when the link is gone. */
  sendText(text: string): Promise<SendTextResult> {
    return this.use((c) => c.sendText(text));
  }
  deleteChar(): Promise<void> {
    return this.use((c) => c.deleteChar());
  }
  enter(): Promise<void> {
    return this.use((c) => c.enter());
  }
  listApps(): Promise<RemoteApp[]> {
    return this.use((c) => c.listApps());
  }
  /** false = "Couldn't open Netflix. It may not be on this TV." */
  async openApp(app: RemoteApp): Promise<boolean> {
    return this.use((c) => c.openApp(app)).catch(() => false);
  }
  /**
   * "Turn on TV": calls it, and tries to reach it, for 20 seconds; follow it in `snapshot.wake`. A second tap meanwhile
   * does nothing. Ends by itself when the screen leaves. Not every TV listens.
   */
  wake(): void {
    const { current, status, canWake, noWifi } = this.snapshot;
    if (!current || !canWake || noWifi || !this.screens || !this.active || !this.secret) return;
    if (status === 'connected' || status === 'needsPairing' || status === 'blocked' || this.snapshot.wake?.phase === 'waiting') return;
    const macs = this.deps.macsOf(this.secret);
    // A fresh start: the attempt that runs may be in a long pause.
    this.hangUp();
    const call = () => void this.deps.wake(macs, this.snapshot.current?.device.ip ?? current.device.ip).catch(() => {});
    const late = setTimeout(() => {
      const endsAt = this.snapshot.wake?.endsAt ?? 0;
      this.stopWaking?.();
      // It goes on trying calmly in the background: a slow TV still gets in.
      this.set({ wake: { phase: 'failed', endsAt } });
    }, WAKE_MS);
    const again = setInterval(call, WAKE_AGAIN_MS);
    this.stopWaking = () => {
      clearInterval(again);
      clearTimeout(late);
      this.stopWaking = null;
    };
    this.set({ wake: { phase: 'waiting', endsAt: Date.now() + WAKE_MS } });
    call();
    this.start();
  }
  private endWake(): void {
    this.stopWaking?.();
    if (this.snapshot.wake) this.set({ wake: null });
  }

  private async use<T>(work: (c: RemoteConnection) => Promise<T>): Promise<T> {
    if (!this.connection) throw new RemoteError('unreachable');
    return work(this.connection);
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, ms));
    signal?.addEventListener('abort', done);
  });
}
