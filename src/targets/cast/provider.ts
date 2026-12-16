import { lanNetwork } from '@/net/lan';
import type { LanNetwork } from '@/net/types';
import { fileServer } from '@/server';
import type { FileServer } from '@/server/types';

import { TargetError, type Availability, type TargetDevice, type TargetProvider } from '../types';
import { CastHub } from './hub';
import { createNativeSdk } from './nativeSdk';
import type { CastSdk, SdkDevice, SdkSessionEvent } from './sdk';
import { CastSession } from './session';

const toTarget = (d: SdkDevice): TargetDevice => ({ id: d.id, kind: 'cast', name: d.name, model: d.model, ip: d.ip });

export class CastProvider implements TargetProvider {
  readonly kind = 'cast';
  private hubOrNot: CastHub | undefined;

  constructor(
    private readonly sdk: () => CastSdk,
    private readonly net: () => Pick<LanNetwork, 'wifi' | 'onWifiChange' | 'localNetworkAllowed'>,
    private readonly server?: () => Pick<FileServer, 'onFetch'>,
    private readonly now: () => number = Date.now,
  ) {}

  private get hub(): CastHub {
    return (this.hubOrNot ??= new CastHub(this.sdk()));
  }

  /** false = no Google Cast here. Never rejects. */
  private async ready(): Promise<boolean> {
    try {
      return await this.hub.start();
    } catch {
      return false;
    }
  }

  /**
   * Once, when the app starts. The SDK may have revived the session of an app that was killed: it is dropped here, long
   * before S-10 is opened. Never rejects.
   */
  async start(): Promise<void> {
    await this.ready();
  }

  async availability(): Promise<Availability> {
    if (!(await this.ready())) return 'notOnThisPhone';
    const net = this.net();
    if (!(await net.wifi()).connected) return 'noWifi';
    return (await net.localNetworkAllowed()) ? 'ready' : 'needsPermission';
  }

  async discover(onFound: (device: TargetDevice) => void, signal: AbortSignal): Promise<void> {
    if (await this.ready()) await this.hub.search((d) => onFound(toTarget(d)), signal);
  }

  async connect(device: TargetDevice, signal: AbortSignal): Promise<CastSession> {
    if (!(await this.ready())) throw new TargetError('refused', 'no Google Cast on this phone');
    const { hub, now } = this;
    // Events can come before the session object exists.
    let session: CastSession | null = null;
    const early: SdkSessionEvent[] = [];
    const found = await hub.open(device.id, (e) => (session ? session.onSdk(e) : early.push(e)), signal);
    try {
      const [volume, wifi] = await Promise.all([hub.sdk.volume().catch(() => null), this.net().wifi()]);
      if (signal.aborted) throw new TargetError('unreachable', 'cancelled');
      const told = found ?? { id: device.id, name: device.name };
      const reads = this.watchReads();
      session = new CastSession({ ...toTarget(told), ip: told.ip ?? device.ip }, hub, told, volume, {
        net: this.net(),
        wifi,
        fetched: reads?.fetched,
        now,
      });
      if (reads) session.subscribe((s) => s.connection === 'ended' && reads.off());
      for (const e of early) if (e.type === 'ended' || e.type === 'suspended') session.onSdk(e);
      return session;
    } catch (e) {
      await hub.close(true);
      throw e;
    }
  }

  private watchReads(): { fetched(url: string): boolean; off(): void } | undefined {
    const read = new Set<string>();
    try {
      const off = this.server?.().onFetch((e) => void (e.bytesSent > 0 && read.add(e.url)));
      return off && { fetched: (url) => read.has(url), off };
    } catch {
      return undefined;
    }
  }
}

export const castProvider = new CastProvider(createNativeSdk, lanNetwork, fileServer);
