import type { LanHttp } from '@/net/http';
import { lanHttp, lanNetwork, type LanNetworkPlus } from '@/net/lan';
import type { SsdpAnswer } from '@/net/types';
import { isKind, parseDeviceDescription, serviceOf, type UpnpDevice } from '@/net/upnp/device';
import { ST_RENDERER, usnToUdn } from '@/net/upnp/ssdp';
import { urlParts } from '@/net/upnp/url';
import { decodeXmlBytes } from '@/net/upnp/xml';

import { TargetError, type Availability, type TargetDevice, type TargetProvider } from '../types';
import { toTargetError } from './errors';
import { Renderer } from './renderer';
import { DlnaSession } from './session';
import { clearTimeout, setTimeout } from '@/platform/timers';

const DESCRIBE_MS = 5_000;
/** During a search, which ends by itself: on bad Wi-Fi each packet can take seconds, and starting again costs them anew. */
const DESCRIBE_FOUND_MS = 10_000;
/** Enough for MX 2 plus a slow TV, with a few questions lost on the way. */
const FIND_AGAIN_MS = 6_000;
const KNOWN_AGAIN_MS = 3_000;

/** `signal` of our own that also ends with the caller's, or after `ms`. React Native has no AbortSignal.any / timeout. */
function limited(outer: AbortSignal, ms: number): { controller: AbortController; done(): void } {
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (outer.aborted) stop();
  outer.addEventListener('abort', stop);
  const timer = setTimeout(stop, ms);
  return {
    controller,
    done() {
      clearTimeout(timer);
      outer.removeEventListener('abort', stop);
      stop();
    },
  };
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener('abort', end);
  });

const isRenderer = (d: UpnpDevice) => isKind(d.type, 'MediaRenderer') && serviceOf(d, 'AVTransport') !== undefined;

export class DlnaProvider implements TargetProvider {
  readonly kind = 'dlna';

  constructor(
    private readonly net: () => LanNetworkPlus,
    private readonly http: () => LanHttp,
    private readonly now: () => number = Date.now,
  ) {}

  async availability(): Promise<Availability> {
    const net = this.net();
    if (!net.ssdpAvailable) return 'notOnThisPhone';
    if (!(await net.wifi()).connected) return 'noWifi';
    return (await net.localNetworkAllowed()) ? 'ready' : 'needsPermission';
  }

  /**
   * `known`: remembered TVs. They are also asked directly, at the address they had: that is an ordinary connection, which
   * arrives where a multicast question gets lost (bad Wi-Fi, routers that filter it).
   */
  async discover(onFound: (device: TargetDevice) => void, signal: AbortSignal, known: readonly TargetDevice[] = []): Promise<void> {
    const asked = new Set<string>();
    const seen = new Set<string>();
    const report = (d: TargetDevice) => {
      seen.add(d.id);
      onFound(d);
    };
    const answer = async (a: SsdpAnswer) => {
      const url = a.headers.location;
      // Some boxes answer every search with everything they are.
      if (!url || asked.has(url) || (a.headers.st && !isKind(a.headers.st, 'MediaRenderer'))) return;
      asked.add(url);
      try {
        for (const d of await this.renderersAt(url, signal, DESCRIBE_FOUND_MS)) if (!signal.aborted) report(toTarget(d, url, a.ip));
      } catch {
        asked.delete(url); // busy or just waking up: the next answer, 3 seconds later, tries again
      }
    };
    const askKnown = async (tv: TargetDevice) => {
      const url = tv.descriptionUrl;
      if (!url) return;
      while (!signal.aborted && !seen.has(tv.id)) {
        // A stranger may have this address now: only the TV itself counts.
        const d = (await this.renderersAt(url, signal, DESCRIBE_FOUND_MS).catch(() => [])).find((r) => r.udn === tv.id);
        if (signal.aborted || seen.has(tv.id)) return;
        if (d) return report(toTarget(d, url, tv.ip));
        await wait(KNOWN_AGAIN_MS, signal); // just switched on, or its port changed and the search will tell
      }
    };
    for (const tv of known) if (tv.kind === 'dlna') void askKnown(tv);
    await this.net().ssdpSearch([ST_RENDERER], (a) => void answer(a), signal);
  }

  /** Asks this address directly, and everybody at once in case it only listens to the group. */
  async probe(ip: string, signal: AbortSignal): Promise<TargetDevice | null> {
    let found: TargetDevice | null = null;
    await this.search(ip, FIND_AGAIN_MS, signal, async (a, stop) => {
      if (a.ip !== ip || !a.headers.location) return;
      const [d] = await this.renderersAt(a.headers.location, signal);
      if (!d) return;
      found ??= toTarget(d, a.headers.location, a.ip);
      stop();
    });
    return found;
  }

  async connect(device: TargetDevice, signal: AbortSignal): Promise<DlnaSession> {
    let upnp: UpnpDevice | undefined;
    let url = device.descriptionUrl;
    if (url) upnp = (await this.renderersAt(url, signal).catch(() => [])).find((d) => d.udn === device.id);
    if (!upnp && !signal.aborted) {
      const again = await this.locate(device, signal).catch(() => null);
      upnp = again?.device;
      url = again?.url;
    }
    if (signal.aborted || !upnp || !url) throw new TargetError('unreachable', 'the TV does not answer');
    const renderer = new Renderer(this.http(), upnp);
    try {
      const [info, wifi] = await Promise.all([renderer.readInfo(signal), this.net().wifi()]);
      await renderer.transport(); // everything above forgives silence: make sure it obeys too
      if (signal.aborted) throw new TargetError('unreachable', 'cancelled');
      return new DlnaSession(toTarget(upnp, url, device.ip), renderer, info, {
        net: this.net(),
        wifi,
        relocate: async (s) => (await this.locate(device, s))?.device ?? null,
        createRenderer: (d) => new Renderer(this.http(), d),
        now: this.now,
      });
    } catch (e) {
      throw toTargetError(e);
    }
  }

  private async renderersAt(url: string, signal: AbortSignal, timeoutMs = DESCRIBE_MS): Promise<UpnpDevice[]> {
    const r = await this.http()({ method: 'GET', url, timeoutMs, signal });
    return r.status === 200 ? parseDeviceDescription(decodeXmlBytes(r.body), url).filter(isRenderer) : [];
  }

  /** Only opens the description of the device asked for. */
  private async locate({ id: udn, ip }: TargetDevice, signal: AbortSignal): Promise<{ device: UpnpDevice; url: string } | null> {
    let found: { device: UpnpDevice; url: string } | null = null;
    await this.search(ip ?? null, FIND_AGAIN_MS, signal, async (a, stop) => {
      const url = a.headers.location;
      if (!url || found || usnToUdn(a.headers.usn) !== udn) return;
      const device = (await this.renderersAt(url, signal)).find((d) => d.udn === udn);
      if (!device) return;
      found = { device, url };
      stop();
    });
    return found;
  }

  private async search(
    ip: string | null,
    ms: number,
    signal: AbortSignal,
    onAnswer: (a: SsdpAnswer, stop: () => void) => Promise<void>,
  ): Promise<void> {
    const net = this.net();
    if (!net.ssdpAvailable) return;
    const { controller, done } = limited(signal, ms);
    const pending = new Map<string, Promise<void>>();
    const heard = (a: SsdpAnswer) => {
      const key = `${a.headers.location}|${a.headers.usn}`;
      if (!pending.has(key)) pending.set(key, onAnswer(a, done).catch(() => void pending.delete(key)));
    };
    try {
      await Promise.all([
        net.ssdpSearch([ST_RENDERER], heard, controller.signal),
        ip ? net.ssdpAsk(ip, [ST_RENDERER, 'upnp:rootdevice'], heard, controller.signal).catch(() => {}) : undefined,
      ]);
      await Promise.all(pending.values());
    } finally {
      done();
    }
  }
}

function toTarget(d: UpnpDevice, url: string, ip: string | undefined): TargetDevice {
  return { id: d.udn, kind: 'dlna', name: d.name, brand: d.brand, model: d.model, ip: ip ?? urlParts(url)?.host, descriptionUrl: url };
}

/** iPhone: reports `notOnThisPhone` until the multicast entitlement is in the build (docs/adr/0002). */
export const dlnaProvider = new DlnaProvider(lanNetwork, lanHttp);
