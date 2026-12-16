/** Jest only: the real protocol code, over real sockets, against the mock TVs of qa/mocks. */
import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';

import type { LanNetwork, MdnsService, SsdpAnswer, WifiState } from '@/net/types';

import { createProviders } from '../brands';
import type { NativeTls } from '../link/native';
import { createWire } from '../link/link';
import type { RemoteDeps, RemoteHttp } from '../shared';
import type { PairingUi, RemoteBrand, RemoteProvider } from '../types';

/* eslint-disable @typescript-eslint/no-require-imports */
const { createNativeTls } = require('../../../qa/mocks/nativeTls') as {
  createNativeTls(map: (host: string, port: number) => { host: string; port: number } | null): NativeTls & {
    woken: { macs: string[]; host: string }[];
    openLinks(): number;
  };
};
export interface MockTv {
  /** What the TV has received; see each mock. */
  tv: Record<string, any>;
  q: Record<string, any>;
  portMap(): Record<number, number>;
  /** Both resolve when the phone knows: await them before typing. */
  openBox(text?: string): Promise<unknown>;
  closeBox(): Promise<unknown>;
  forgetPhones(): void;
  cut(): void;
  off(): Promise<void>;
  on(): Promise<void>;
  newCertificate(): Promise<void>;
  update?(): Promise<void>;
  idle?(how?: 'refused' | 'silent'): void;
  awake?(): Promise<void>;
  uuid?: string;
}
type Start = (quirks?: Record<string, unknown>) => Promise<MockTv>;
const STARTS: Record<RemoteBrand, Start> = {
  samsung: (require('../../../qa/mocks/samsung') as { startSamsung: Start }).startSamsung,
  lg: (require('../../../qa/mocks/lg') as { startLg: Start }).startLg,
  androidtv: (require('../../../qa/mocks/androidtv') as { startAndroidTv: Start }).startAndroidTv,
  roku: (require('../../../qa/mocks/roku') as { startRoku: Start }).startRoku,
  firetv: (require('../../../qa/mocks/firetv') as { startFireTv: Start }).startFireTv,
};

export const TV_IP = '192.168.1.50';

export class FakeNet implements LanNetwork {
  ssdpAvailable = true;
  allowed = true;
  state: WifiState = { connected: true, ip: '192.168.1.10', networkId: 'home' };
  ssdp: SsdpAnswer[] = [];
  mdns: MdnsService[] = [];
  private readonly listeners = new Set<(s: WifiState) => void>();
  wifi = async () => this.state;
  onWifiChange = (l: (s: WifiState) => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  setWifi(s: WifiState): void {
    this.state = s;
    for (const l of this.listeners) l(s);
  }
  localNetworkAllowed = async () => this.allowed;
  private until = (signal: AbortSignal) => new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
  async ssdpSearch(targets: string[], onAnswer: (a: SsdpAnswer) => void, signal: AbortSignal): Promise<void> {
    for (const a of this.ssdp) if (targets.includes(a.headers.st ?? '')) onAnswer(a);
    await this.until(signal);
  }
  async mdnsBrowse(type: string, onFound: (s: MdnsService) => void, signal: AbortSignal): Promise<void> {
    for (const s of this.mdns) if (s.type === type) onFound(s);
    await this.until(signal);
  }
}

export interface Rig {
  deps: RemoteDeps;
  net: FakeNet;
  native: ReturnType<typeof createNativeTls>;
  providers: Record<RemoteBrand, RemoteProvider>;
  /** Secrets the TV renewed. */
  renewed: string[];
  /** Puts a mock at an address of the home network. */
  start(brand: RemoteBrand, quirks?: Record<string, unknown>, ip?: string): Promise<MockTv>;
  place(tv: MockTv | null, ip?: string): void;
  stop(): Promise<void>;
}

export function makeRig(): Rig {
  const at = new Map<string, MockTv>();
  const all = new Set<MockTv>();
  const map = (host: string, port: number) => {
    const real = at.get(host)?.portMap()[port];
    return real ? { host: '127.0.0.1', port: real } : null;
  };
  const native = createNativeTls(map);
  const http: RemoteHttp = async ({ method, url, timeoutMs, signal }) => {
    const u = new URL(url);
    const to = map(u.hostname, Number(u.port));
    if (!to) throw new Error('refused');
    // Node's own client: jest-expo replaces `fetch`.
    return new Promise((resolve, reject) => {
      const r = request({ host: to.host, port: to.port, path: u.pathname, method, timeout: timeoutMs, agent: false }, (res) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: new Uint8Array(Buffer.concat(parts)) }));
      });
      r.on('timeout', () => r.destroy(new Error('timeout')));
      r.on('error', reject);
      signal?.addEventListener('abort', () => r.destroy(new Error('aborted')));
      r.end();
    });
  };
  const net = new FakeNet();
  const renewed: string[] = [];
  const deps: RemoteDeps = {
    net,
    http,
    wire: createWire({
      native,
      sha256: async (b) => new Uint8Array(createHash('sha256').update(b).digest()),
      random: (n) => new Uint8Array(randomBytes(n)),
    }),
    onSecret: (_, secret) => void renewed.push(secret),
  };
  return {
    deps, net, native, renewed,
    providers: Object.fromEntries(createProviders(deps).map((p) => [p.brand, p])) as Record<RemoteBrand, RemoteProvider>,
    async start(brand, quirks, ip = TV_IP) {
      const tv = await STARTS[brand](quirks);
      all.add(tv);
      at.set(ip, tv);
      return tv;
    },
    place(tv, ip = TV_IP) {
      if (tv) at.set(ip, tv);
      else at.delete(ip);
    },
    async stop() {
      await Promise.all([...all].map((t) => t.off()));
    },
  };
}

export const never = () => new AbortController().signal;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export async function eventually(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('never happened');
    await sleep(5);
  }
}
/** A user in front of the TV: reads the code (or types `codes` first). */
export function person(tv: MockTv, codes: string[] = []): PairingUi & { prompts: number; asked: boolean[] } {
  const ui = {
    prompts: 0,
    asked: [] as boolean[],
    onPrompt: () => void ui.prompts++,
    askCode: async (wrong: boolean) => {
      ui.asked.push(wrong);
      await sleep(5);
      return codes.shift() ?? (tv.tv.code as string);
    },
  };
  return ui;
}
