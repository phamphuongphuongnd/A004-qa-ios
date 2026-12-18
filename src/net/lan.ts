import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { LanHttpError, type LanHttp, type LanHttpErrorKind } from './http';
import { native, type TVBeamNetNative } from './native';
import type { LanNetwork, SsdpAnswer, WifiState } from './types';
import { parseSsdp } from './upnp/ssdp';
import { clearTimeout, setTimeout } from '@/platform/timers';

/** What targets/dlna and sources/mediaServer need on top of the shared contract. */
export interface LanNetworkPlus extends LanNetwork {
  wifi(): Promise<WifiPlus>;
  /** M-SEARCH sent to one address instead of the group. Not proven on a real TV yet (research/feasibility.md). */
  ssdpAsk(ip: string, searchTargets: string[], onAnswer: (answer: SsdpAnswer) => void, signal: AbortSignal): Promise<void>;
}
export interface WifiPlus extends WifiState {
  prefix?: number;
}

let nextId = 1;

/** Runs a native job until `signal` aborts; `listen` returns its unsubscribe. An abort is the normal end, not an error. */
async function untilAborted(
  signal: AbortSignal,
  listen: (id: number) => { remove(): void },
  start: (id: number) => Promise<void>,
  stop: (id: number) => void,
): Promise<void> {
  if (signal.aborted) return;
  const id = nextId++;
  const sub = listen(id);
  const onAbort = () => stop(id);
  signal.addEventListener('abort', onAbort);
  try {
    await start(id);
  } catch (e) {
    if (!signal.aborted) throw e;
  } finally {
    signal.removeEventListener('abort', onAbort);
    sub.remove();
  }
}

export function createLanNetwork(net: TVBeamNetNative, ssdpAvailable: boolean): LanNetworkPlus {
  const ssdp = async (host: string | null, targets: string[], onAnswer: (a: SsdpAnswer) => void, signal: AbortSignal) => {
    if (!ssdpAvailable) return;
    await untilAborted(
      signal,
      (id) =>
        net.addListener('onSsdp', (e) => {
          const answer = e.id === id && !signal.aborted ? parseSsdp(e.text, e.ip) : null;
          if (answer) onAnswer(answer);
        }),
      (id) => net.ssdpSearch(id, targets, host),
      (id) => net.ssdpStop(id),
    );
  };
  return {
    ssdpAvailable,
    wifi: async () => net.wifi(),
    onWifiChange(listener) {
      const sub = net.addListener('onWifiChange', listener);
      return () => sub.remove();
    },
    localNetworkAllowed: () => net.localNetworkAllowed(),
    ssdpSearch: (targets, onAnswer, signal) => ssdp(null, targets, onAnswer, signal),
    ssdpAsk: (ip, targets, onAnswer, signal) => ssdp(ip, targets, onAnswer, signal),
    mdnsBrowse: (type, onFound, signal) =>
      untilAborted(
        signal,
        (id) =>
          net.addListener('onMdns', (e) => {
            if (e.id === id && !signal.aborted) onFound(e.service);
          }),
        (id) => net.mdnsBrowse(id, type),
        (id) => net.mdnsStop(id),
      ),
  };
}

const KINDS: Record<string, LanHttpErrorKind> = { ERR_TIMEOUT: 'timeout', ERR_REFUSED: 'refused' };

export function createLanHttp(net: TVBeamNetNative): LanHttp {
  return async ({ method, url, headers, body, timeoutMs, signal }) => {
    if (signal?.aborted) throw new LanHttpError('aborted');
    const id = nextId++;
    let ended: LanHttpErrorKind | null = null;
    let giveUp: (e: LanHttpError) => void = () => {};
    // The caller is released at once: closing a connection that hangs can itself take a while.
    const cut = new Promise<never>((_, reject) => (giveUp = reject));
    const end = (kind: LanHttpErrorKind) => {
      ended = kind;
      net.httpAbort(id);
      giveUp(new LanHttpError(kind, `${kind}: ${method} ${url}`));
    };
    const onAbort = () => end('aborted');
    signal?.addEventListener('abort', onAbort);
    // The native limits are per step; a device that sends one byte a second would never hit them.
    const dueAt = Date.now() + timeoutMs;
    let timer = setTimeout(() => {
      // Far too late: the app slept, and the answer may be waiting behind this timer. Let it through first.
      if (Date.now() - dueAt > 2_000) timer = setTimeout(() => end('timeout'), 1_000);
      else end('timeout');
    }, timeoutMs);
    try {
      const call = net.http(id, method, url, headers ?? {}, body ?? null, timeoutMs);
      const bytes = await Promise.race([call, cut]);
      return { status: (bytes[0] << 8) | bytes[1], body: bytes.subarray(2) };
    } catch (e) {
      if (ended) throw e instanceof LanHttpError ? e : new LanHttpError(ended);
      throw new LanHttpError(KINDS[(e as { code?: string }).code ?? ''] ?? 'unreachable', (e as Error).message);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };
}

function required(): TVBeamNetNative {
  if (!native) throw new Error('modules/tvbeam-net is not in this build');
  return native;
}

const ssdpAvailable = Platform.OS === 'android' || Constants.expoConfig?.extra?.iosMulticast === true;
let network: LanNetworkPlus | undefined;
let http: LanHttp | undefined;

/** Lazy: importing this file must not need the native module (Jest). */
export const lanNetwork = (): LanNetworkPlus => (network ??= createLanNetwork(required(), ssdpAvailable));
export const lanHttp = (): LanHttp => (http ??= createLanHttp(required()));
