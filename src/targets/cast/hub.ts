import { TargetError } from '../types';
import { toTargetError } from './errors';
import type { CastSdk, SdkDevice, SdkSessionEvent } from './sdk';
import { clearInterval, clearTimeout, setInterval, setTimeout } from '@/platform/timers';

const FIND_MS = 8_000;
const LOOK_MS = 2_000;
const START_MS = 14_000;
/** "Stop casting" has 2 seconds in all (§3.8). */
const END_MS = 1_200;
const FREE_MS = 3_000;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * THE place that decides which SDK session may live. The SDK has one session for the whole app and starts or revives it
 * on its own: after the app was killed, when Wi-Fi comes back late, when a slow TV answers after "Cancel". The rule:
 * a session nobody here asked for is ended at once (product.md §3.6: TVBeam never reconnects by itself).
 */
export class CastHub {
  private owner: ((event: SdkSessionEvent) => void) | null = null;
  private started = false;
  private searching = 0;
  private closing: Promise<void> = Promise.resolve();
  private readonly watchers = new Set<(event: SdkSessionEvent) => void>();
  /** The last start was given up: what it opened on the TV is ours to close. */
  private gaveUp = false;

  constructor(readonly sdk: CastSdk) {}

  /** Idempotent; does nothing on a phone without Cast. */
  async start(): Promise<boolean> {
    if (!(await this.sdk.usable())) return false;
    if (this.started) return true;
    this.started = true;
    this.sdk.onSession((e) => this.onSession(e));
    if (!this.owner && (await this.sdk.busy())) await this.evict();
    return true;
  }

  private onSession(e: SdkSessionEvent): void {
    for (const w of [...this.watchers]) w(e);
    if (this.owner) this.owner(e);
    else if (e.type === 'started' || e.type === 'resumed') void this.evict();
  }

  private evict(): Promise<void> {
    const ours = this.gaveUp;
    this.gaveUp = false;
    // Otherwise leave the TV alone: by now somebody else may be watching something there.
    return this.sdk.endSession(ours).catch(() => {});
  }

  private until(types: SdkSessionEvent['type'][], ms: number): { done: Promise<SdkSessionEvent | null>; cancel(): void } {
    let finish: (e: SdkSessionEvent | null) => void = () => {};
    const done = new Promise<SdkSessionEvent | null>((resolve) => {
      const timer = setTimeout(() => finish(null), ms);
      const watch = (e: SdkSessionEvent) => {
        if (types.includes(e.type)) finish(e);
      };
      finish = (e) => {
        clearTimeout(timer);
        this.watchers.delete(watch);
        resolve(e);
      };
      this.watchers.add(watch);
    });
    return { done, cancel: () => finish(null) };
  }

  // ---------------------------------------------------------------- finding

  async search(onFound: (device: SdkDevice) => void, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const told = new Map<string, string>();
    const tell = (list: SdkDevice[]) => {
      for (const d of list) {
        const now = JSON.stringify(d);
        if (signal.aborted || d.local === false || told.get(d.id) === now) continue;
        told.set(d.id, now);
        onFound(d);
      }
    };
    const off = this.sdk.onDevices(tell);
    // Also asked again and again: on Android the library listens for new devices only if Play services were there when the app
    // opened. Switched on or updated since, they list the TV and nobody tells us.
    const look = setInterval(() => void this.sdk.devices().then(tell, () => {}), LOOK_MS);
    try {
      if (this.searching++ === 0) await this.sdk.startDiscovery();
      tell(await this.sdk.devices());
      if (!signal.aborted) await new Promise<void>((r) => signal.addEventListener('abort', () => r()));
    } finally {
      clearInterval(look);
      off();
      if (--this.searching === 0) await this.sdk.stopDiscovery().catch(() => {});
    }
  }

  private async find(id: string, signal: AbortSignal): Promise<SdkDevice | null> {
    const known = (await this.sdk.devices()).find((d) => d.id === id);
    if (known || signal.aborted) return known ?? null;
    const stop = new AbortController();
    const end = () => stop.abort();
    signal.addEventListener('abort', end);
    const timer = setTimeout(end, FIND_MS);
    let found: SdkDevice | null = null;
    try {
      await this.search((d) => {
        if (d.id !== id) return;
        found = d;
        end();
      }, stop.signal);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
    }
    return found;
  }

  // ---------------------------------------------------------------- one session

  /** Resolves when the TV's player is up. From then on every SDK session event goes to `onEvent`, until `close`. */
  async open(id: string, onEvent: (event: SdkSessionEvent) => void, signal: AbortSignal): Promise<SdkDevice | null> {
    const stopped = () => new TargetError('unreachable', 'cancelled');
    await this.closing;
    const device = await this.find(id, signal);
    if (signal.aborted) throw stopped();
    if (!device) throw new TargetError('unreachable', 'the TV is not on this network');
    await this.free();
    if (signal.aborted) throw stopped();

    this.owner = onEvent;
    this.gaveUp = false;
    const answer = this.until(['started', 'startFailed', 'ended'], START_MS);
    signal.addEventListener('abort', answer.cancel);
    try {
      if (!(await this.sdk.startSession(id))) throw new TargetError('unreachable', 'the TV left the list');
      const e = await answer.done;
      if (signal.aborted) throw stopped();
      if (!e) throw new TargetError('timeout', 'the TV did not start the player');
      if (e.type === 'startFailed' || e.type === 'ended') throw toTargetError(e.error ?? 'the TV refused');
      return (await this.sdk.connectedDevice().catch(() => null)) ?? device;
    } catch (e) {
      answer.cancel();
      this.owner = null;
      this.gaveUp = true;
      await this.sdk.endSession(true).catch(() => {});
      throw toTargetError(e);
    } finally {
      signal.removeEventListener('abort', answer.cancel);
    }
  }

  /** The SDK cannot start a session while another one is still going away. */
  private async free(): Promise<void> {
    for (let waited = 0; (await this.sdk.busy()) && waited < FREE_MS; waited += 200) {
      if (waited === 0) await this.sdk.endSession(false).catch(() => {});
      await wait(200);
    }
  }

  /** `stopReceiver` false leaves what is on the TV: it belongs to somebody else. Never rejects. */
  close(stopReceiver: boolean): Promise<void> {
    if (!this.owner) return this.closing;
    this.owner = null;
    const ended = this.until(['ended'], END_MS);
    this.closing = (async () => {
      try {
        await this.sdk.endSession(stopReceiver);
        if (!(await this.sdk.busy())) ended.cancel();
        await ended.done;
      } catch {
        ended.cancel();
      }
    })();
    return this.closing;
  }
}
