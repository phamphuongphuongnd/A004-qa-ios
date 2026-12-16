/** What S-11 shows while casting to a browser: the address, who has opened it, and whether it may play sound yet. */
export interface BrowserLinkInfo {
  /** `http://192.168.1.24:8090/k7mq` */
  url: string;
  state: 'waiting' | 'connected';
  /** "Connected: browser on 192.168.1.40" */
  ip?: string;
  /** Nobody has pressed OK on the TV yet: films play without sound, music waits. Say so, it is no error. */
  soundBlocked: boolean;
}

/** null = no link: not casting to a browser. Made for useSyncExternalStore(link.subscribe, link.get). */
export class BrowserLink {
  private info: BrowserLinkInfo | null = null;
  private readonly listeners = new Set<() => void>();

  get = (): BrowserLinkInfo | null => this.info;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  open(url: string): void {
    this.change({ url, state: 'waiting', soundBlocked: false });
  }

  set(patch: Partial<BrowserLinkInfo> | null): void {
    if (!patch) return this.change(null);
    const { info } = this;
    if (!info || (Object.keys(patch) as (keyof BrowserLinkInfo)[]).every((k) => patch[k] === info[k])) return;
    this.change({ ...info, ...patch });
  }

  private change(next: BrowserLinkInfo | null): void {
    if (next === this.info) return;
    this.info = next;
    for (const l of [...this.listeners]) l();
  }
}
