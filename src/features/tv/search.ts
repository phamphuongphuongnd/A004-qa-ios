/**
 * One look for TVs (product.md §3.6): 10 seconds with every provider, while S-10 is open. The rules of S-10 that are not
 * about drawing are here: no Wi-Fi and a refused permission are said as such, never as "No TVs found" (§6).
 */
import type { LanNetwork, WifiState } from '@/net/types';
import type { TargetDevice, TargetProvider } from '@/targets/types';

export const ROUND_MS = 10_000;
/** A provider that does not even say whether it can work (Play services that hang) must not stop the others. */
const ANSWER_MS = 4_000;

export interface TvSearchState {
  /** null = not known yet: nothing is said about it. */
  wifi: boolean | null;
  /** A network without a password ("You're on public Wi-Fi"). Only where the phone tells. */
  openWifi: boolean;
  /** iPhone said no to "local network". */
  refused: boolean;
  searching: boolean;
  /** At least one round ran to its end since the sheet was opened. */
  searched: boolean;
  /** Who answered: in this round, and until it is over in the one before. */
  found: readonly TargetDevice[];
  /** Android without Google Play services. */
  noGoogleCast: boolean;
}
const START: TvSearchState = { wifi: null, openWifi: false, refused: false, searching: false, searched: false, found: [], noGoogleCast: false };

export interface TvSearchDeps {
  providers: readonly TargetProvider[];
  network: Pick<LanNetwork, 'wifi' | 'onWifiChange'>;
  /** Remembered TVs, asked at the address they had. */
  known: () => readonly TargetDevice[];
}

const same = (a: TargetDevice, b: TargetDevice) => a.kind === b.kind && a.id === b.id;
const add = (list: readonly TargetDevice[], d: TargetDevice) => {
  const i = list.findIndex((x) => same(x, d));
  return i < 0 ? [...list, d] : list.map((x, n) => (n === i ? { ...x, ...d } : x));
};
const within = <T>(p: Promise<T>, ms: number, late: T): Promise<T> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(late), ms);
    const done = (v: T) => (clearTimeout(timer), resolve(v));
    p.then(done, () => done(late));
  });

export class TvSearch {
  private state = START;
  private round: AbortController | null = null;
  private offWifi: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: TvSearchDeps) {}

  get = (): TvSearchState => this.state;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  private set(patch: Partial<TvSearchState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of [...this.listeners]) l();
  }

  /** S-10 is open: looks at once, and again when the Wi-Fi comes back. */
  open(): void {
    this.offWifi ??= this.deps.network.onWifiChange((w) => this.onWifi(w));
    void this.search();
  }

  /** S-10 is closed. What was found stays for the next time, to be shown while it looks again. */
  close(): void {
    this.offWifi?.();
    this.offWifi = null;
    this.round?.abort();
    this.round = null;
    this.set({ searching: false, searched: false });
  }

  private onWifi(w: WifiState): void {
    // Whether the network has a password is known a moment after joining it.
    if (w.connected && (w.open === true) !== this.state.openWifi) this.set({ openWifi: w.open === true });
    if (w.connected === this.state.wifi) return;
    if (w.connected) return void this.search();
    this.round?.abort();
    this.round = null;
    this.set({ wifi: false, searching: false, found: [] });
  }

  /** "Enter IP address" found it. */
  add(device: TargetDevice): void {
    this.set({ found: add(this.state.found, device) });
  }

  /** Never rejects. A second call starts over. */
  async search(): Promise<void> {
    this.round?.abort();
    const round = (this.round = new AbortController());
    const { signal } = round;
    this.set({ searching: true });
    const wifi = await within(this.deps.network.wifi(), ANSWER_MS, { connected: true } as WifiState);
    if (signal.aborted) return;
    if (!wifi.connected) {
      this.round = null;
      return this.set({ wifi: false, searching: false, found: [] });
    }
    this.set({ wifi: true, openWifi: wifi.open === true });

    let answered: readonly TargetDevice[] = [];
    let refused = false;
    const onFound = (d: TargetDevice) => {
      if (signal.aborted) return;
      answered = add(answered, d);
      this.set({ found: add(this.state.found, d) });
    };
    const known = this.deps.known();
    const look = async (p: TargetProvider) => {
      const can = await within(p.availability(), ANSWER_MS, 'ready');
      if (signal.aborted) return;
      if (can === 'needsPermission') refused = true;
      else if (can === 'ready') this.set({ refused: false }); // allowed in the settings since the last look
      if (p.kind === 'cast') this.set({ noGoogleCast: can === 'notOnThisPhone' });
      if (can === 'ready') await p.discover(onFound, signal, known);
    };
    const all = Promise.all(this.deps.providers.map((p) => look(p).catch(() => undefined)));
    // Providers look until they are told to stop; when none can, there is nothing to wait for.
    await within(all, ROUND_MS, []);
    if (signal.aborted) return;
    round.abort();
    this.round = null;
    this.set({ searching: false, searched: true, refused, found: answered });
  }
}
