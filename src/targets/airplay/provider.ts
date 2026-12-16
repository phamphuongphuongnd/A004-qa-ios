import { itemStillOpens } from '@/sources/files';

import { TargetError, type Availability, type TargetDevice, type TargetProvider } from '../types';
import { native, type AirPlayNative, type AirPlayRoute } from './native';
import { AirPlaySession, type SessionDeps } from './session';

/** The name of the receiver arrives a moment after the user has picked it. */
const ROUTE_WAIT_MS = 3_000;

const toTarget = (r: AirPlayRoute): TargetDevice => ({ id: 'airplay', kind: 'airplay', name: r.name || 'AirPlay' });

/**
 * Receivers are found and chosen in iOS's own sheet, so there is exactly one device, `airplay`: the receiver iOS is
 * connected to now. `discover` reports it when the user has picked one; only then can `connect` work.
 */
export class AirPlayProvider implements TargetProvider {
  readonly kind = 'airplay';

  constructor(
    private readonly native: AirPlayNative | null,
    private readonly deps: SessionDeps,
  ) {}

  /** No Wi-Fi check: AirPlay also works straight from phone to TV. */
  async availability(): Promise<Availability> {
    return this.native ? 'ready' : 'notOnThisPhone';
  }

  async discover(onFound: (device: TargetDevice) => void, signal: AbortSignal): Promise<void> {
    const { native } = this;
    if (!native || signal.aborted) return;
    const tell = (r: AirPlayRoute) => {
      if (r.active && !signal.aborted) onFound(toTarget(r));
    };
    const sub = native.addListener('onRoute', tell);
    tell(native.route());
    await new Promise<void>((r) => signal.addEventListener('abort', () => r()));
    sub.remove();
  }

  async connect(device: TargetDevice, signal: AbortSignal): Promise<AirPlaySession> {
    const { native } = this;
    if (!native) throw new TargetError('refused', 'AirPlay is for iPhone and iPad');
    const route = await this.waitForRoute(native, signal);
    if (signal.aborted || !route) throw new TargetError('unreachable', 'no AirPlay receiver is chosen');
    return new AirPlaySession({ ...toTarget(route), name: route.name || device.name }, native, this.deps);
  }

  private waitForRoute(native: AirPlayNative, signal: AbortSignal): Promise<AirPlayRoute | null> {
    const now = native.route();
    if (now.active) return Promise.resolve(now);
    return new Promise((resolve) => {
      const end = (r: AirPlayRoute | null) => {
        clearTimeout(timer);
        sub.remove();
        signal.removeEventListener('abort', cancel);
        resolve(r);
      };
      const cancel = () => end(null);
      const timer = setTimeout(cancel, ROUTE_WAIT_MS);
      const sub = native.addListener('onRoute', (r) => {
        if (r.active) end(r);
      });
      signal.addEventListener('abort', cancel);
    });
  }
}

export const airPlayProvider = new AirPlayProvider(native, { stillOpens: itemStillOpens });
