import type { MediaItem, MediaKind } from '@/media/types';
import { LanHttpError, type LanHttp } from '@/net/http';
import type { LanNetworkPlus, WifiPlus } from '@/net/lan';
import type { SsdpAnswer } from '@/net/types';
import { ST_RENDERER } from '@/net/upnp/ssdp';
import { utf8 } from '@/net/upnp/testing';

import type { LoadRequest } from '../types';
import { setTimeout } from '@/platform/timers';

export interface MockTv {
  quirks: Record<string, unknown>;
  log: string[];
  state: { state: string; volume: number; mute: number; uri: string; meta: string };
  position(): number;
  remoteStop(): void;
  hang(at: number, ms: number): void;
  otherApp(uri?: string): void;
  handle(r: { method: string; url: string; body?: string }): { status: number; body: string };
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mock = require('../../../qa/mocks/dlna-renderer.cjs') as { createRenderer(quirks?: object): MockTv };

/** A home network with mock TVs on it, on the test's clock. */
export function createLab() {
  const tvs = new Map<string, MockTv>();
  const down = new Map<string, 'refused' | 'timeout'>();
  const wifiListeners = new Set<(w: WifiPlus) => void>();
  let wifi: WifiPlus = { connected: true, ip: '192.168.1.20', prefix: 24, networkId: 'home' };
  let inFlight = 0;
  const seen = { maxInFlight: 0, requests: 0 };

  /** Runs before the TV gets a request: to let something happen between two of them. */
  const hooks: { before?: (body: string) => Promise<void> } = {};

  const http: LanHttp = async ({ method, url, body, timeoutMs, signal }) => {
    await hooks.before?.(body ?? '');
    seen.requests++;
    seen.maxInFlight = Math.max(seen.maxInFlight, ++inFlight);
    try {
      const host = /^http:\/\/([^/]+)/.exec(url)?.[1] ?? '';
      const trouble = wifi.connected ? down.get(host) : 'timeout';
      if (trouble === 'timeout') await new Promise<void>((r) => setTimeout(r, timeoutMs));
      else await new Promise<void>((r) => setTimeout(r, 5));
      if (signal?.aborted) throw new LanHttpError('aborted');
      const tv = tvs.get(host);
      if (trouble || !tv) throw new LanHttpError(trouble ?? 'refused');
      const r = tv.handle({ method, url, body });
      return { status: r.status, body: utf8(r.body) };
    } finally {
      inFlight--;
    }
  };
  const answers = (onAnswer: (a: SsdpAnswer) => void, only?: string) => {
    for (const [host, tv] of tvs) {
      const ip = host.split(':')[0];
      if (down.has(host) || (only && only !== ip)) continue;
      onAnswer({ ip, headers: { location: `http://${host}/`, st: ST_RENDERER, usn: `${String(tv.quirks.udn)}::${ST_RENDERER}` } });
    }
  };
  const untilAbort = (signal: AbortSignal) =>
    new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
  const net: LanNetworkPlus = {
    ssdpAvailable: true,
    wifi: async () => wifi,
    onWifiChange: (l) => (wifiListeners.add(l), () => wifiListeners.delete(l)),
    localNetworkAllowed: async () => true,
    ssdpSearch: async (_t, onAnswer, signal) => (setTimeout(() => answers(onAnswer), 20), untilAbort(signal)),
    ssdpAsk: async (ip, _t, onAnswer, signal) => (setTimeout(() => answers(onAnswer, ip), 20), untilAbort(signal)),
    mdnsBrowse: async () => {},
  };
  return {
    http,
    hooks,
    net,
    seen,
    down,
    tvs,
    wifiListeners,
    addTv(quirks: object = {}, host = '192.168.1.50:2047') {
      const tv = mock.createRenderer(quirks);
      tvs.set(host, tv);
      return tv;
    },
    setWifi(next: WifiPlus) {
      wifi = next;
      wifiListeners.forEach((l) => l(next));
    },
  };
}

const FILES: Record<MediaKind, [string, string]> = {
  photo: ['p.jpg', 'image/jpeg'],
  video: ['v.mp4', 'video/mp4'],
  audio: ['a.mp3', 'audio/mpeg'],
};
export function request(kind: MediaKind = 'video', patch: Partial<LoadRequest> = {}, item: Partial<MediaItem> = {}): LoadRequest {
  const [name, mime] = FILES[kind];
  return {
    item: { key: `files:${name}`, kind, source: 'files', uri: `content://${name}`, name, ...item },
    url: `http://192.168.1.20:8735/token/${name}`,
    mime,
    title: name,
    startMs: 0,
    ...patch,
  };
}
