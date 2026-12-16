/**
 * Jest only: `@/remotes` with the real RemoteManager and the real touchpad, and TVs made of thin air.
 *   jest.mock('@/remotes', () => jest.requireActual('../testing/fakeRemotes').fakeRemotes());
 *   const { world } = jest.requireMock('@/remotes') as FakeRemotes;
 */
import { act, createElement, useEffect, useSyncExternalStore } from 'react';

import type { WifiState } from '@/net/types';
import { BRAND_BETA, remoteBrands } from '@/remotes/brands';
import { homeIp, RemoteManager, SEARCH_MS, WAKE_MS, type RemoteSnapshot } from '@/remotes/manager';
import { touchpad, TOUCHPAD_IDLE } from '@/remotes/touchpad';
import { REMOTE_KEYS, RemoteError, type PairingUi, type RemoteApp, type RemoteConnection, type RemoteDevice, type RemoteFeatures, type RemoteProvider, type SendTextResult } from '@/remotes/types';

const ALL: RemoteFeatures = { keys: new Set(REMOTE_KEYS), text: 'confirmed', apps: 'list' };

/** What the TVs do, and what they heard. Change it before the act. */
export class World {
  /** Found by a search, at once. */
  nearby: RemoteDevice[] = [];
  /** Answer at their address. */
  atAddress: RemoteDevice[] = [];
  /** Throws = not reached, not paired, blocked. */
  connect: (d: RemoteDevice) => Promise<RemoteFeatures> = async () => ALL;
  /** Returns the secret. */
  pair: (d: RemoteDevice, ui: PairingUi, signal: AbortSignal) => Promise<string> = async () => 'secret';
  /** Keys, 'text:…', 'delete', 'enter', 'app:…'. */
  heard: string[] = [];
  text: SendTextResult | Promise<SendTextResult> = 'sent';
  /** A slow answer to "is there a TV at this address?". */
  probing: Promise<void> | null = null;
  apps: RemoteApp[] = [];
  opens = true;
  /** Something goes wrong in the middle of it. */
  broken = false;
  woken = 0;
  macs: string[] = [];
  allowed = true;
  secrets = new Map<string, string>();
  searches = 0;
  private wifiListeners = new Set<(s: WifiState) => void>();
  private links = new Set<(on: boolean) => void>();

  wifi(connected: boolean): void {
    for (const l of this.wifiListeners) l({ connected, networkId: connected ? 'home' : undefined } as WifiState);
  }
  /** The TV goes away. */
  drop(): void {
    for (const l of [...this.links]) l(false);
  }
  make(): RemoteManager {
    // Required here, as late as the hooks under test do: `@/db` is a fake of the test.
    const data = jest.requireMock('@/db') as typeof import('@/db');
    const { db } = data;
    const tv = <T>(what: string, answer: T | Promise<T>): Promise<T> => {
      if (this.broken) return Promise.reject(new RemoteError('unreachable'));
      this.heard.push(what);
      return Promise.resolve(answer);
    };
    const connection = (device: RemoteDevice, features: RemoteFeatures): RemoteConnection => ({
      device,
      features,
      subscribe: (l) => {
        this.links.add(l);
        return () => void this.links.delete(l);
      },
      press: (key) => tv(key, undefined),
      sendText: (text) => tv(`text:${text}`, this.text),
      deleteChar: () => tv('delete', undefined),
      enter: () => tv('enter', undefined),
      listApps: () => (this.broken ? Promise.reject(new RemoteError('unreachable')) : Promise.resolve(this.apps)),
      openApp: (app) => tv(`app:${app.name}`, this.opens),
      close: () => this.links.clear(),
    });
    const provider = (brand: RemoteDevice['brand']): RemoteProvider => ({
      brand,
      discover: async (onFound, signal) => {
        this.searches++;
        this.nearby.filter((d) => d.brand === brand).forEach(onFound);
        await new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
      },
      probe: async (ip) => (await this.probing, this.atAddress.find((d) => d.ip === ip && d.brand === brand) ?? null),
      pair: (d, ui, signal) => this.pair(d, ui, signal),
      connect: async (d) => connection(d, await this.connect(d)),
    });
    return new RemoteManager({
      providers: remoteBrands().map(provider),
      net: {
        wifi: async () => ({ connected: true, networkId: 'home' }) as WifiState,
        onWifiChange: (l: (s: WifiState) => void) => {
          this.wifiListeners.add(l);
          return () => void this.wifiListeners.delete(l);
        },
        localNetworkAllowed: async () => this.allowed,
      } as never,
      store: {
        get: (id) => data.getDevice(db, id)?.remote ?? null,
        remember: (d) => data.rememberRemote(db, d, Date.now()).id,
        forget: (id) => data.forgetDevice(db, id, 'remote'),
        current: () => data.getSettings(db).currentRemoteId,
        setCurrent: (id) => data.setSettings(db, { currentRemoteId: id }),
      },
      secrets: {
        get: async (k) => this.secrets.get(k) ?? null,
        set: async (k, v) => void this.secrets.set(k, v),
        remove: async (k) => void this.secrets.delete(k),
      },
      wake: async () => void this.woken++,
      macsOf: () => this.macs,
    });
  }
}

export function fakeRemotes() {
  let manager: RemoteManager | null = null;
  const self = {
    world: new World(),
    /** As after a restart of the app: reads the database again. */
    restart: () => {
      manager?.dispose();
      manager = null;
      const { secrets } = self.world;
      self.world = new World();
      self.world.secrets = secrets;
    },
    remotes: () => (manager ??= self.world.make()),
    useRemote: <T>(pick: (s: RemoteSnapshot) => T): T => {
      'use no memo';
      const m = self.remotes();
      return useSyncExternalStore(m.subscribe, () => pick(m.getSnapshot()));
    },
    useRemoteScreen: () => useEffect(() => self.remotes().attach(), []),
    BRAND_BETA, remoteBrands, homeIp, SEARCH_MS, WAKE_MS, touchpad, TOUCHPAD_IDLE, REMOTE_KEYS, RemoteError,
  };
  return self;
}
export type FakeRemotes = ReturnType<typeof fakeRemotes>;

/** `@/db` on a database in memory, with the real `useLive` (mock `expo-sqlite` too). */
export function fakeDb() {
  const { makeTestDb } = jest.requireActual('@/db/testing/testDb') as typeof import('@/db/testing/testDb');
  return {
    db: makeTestDb(),
    ...(jest.requireActual('@/db/useLive') as object),
    ...(jest.requireActual('@/db/repos/devices') as object),
    ...(jest.requireActual('@/db/repos/settings') as object),
    ...(jest.requireActual('@/db/repos/recents') as object),
  };
}

/** A hook alone: `const tab = await run(useRemoteTab); tab.now.view`. `tell` = do something and let the hook follow. */
export async function run<T>(hook: () => T) {
  let now!: T;
  const keep = (v: T) => void (now = v);
  function Host() {
    'use no memo';
    keep(hook());
    return null;
  }
  const { createRoot } = jest.requireActual('test-renderer') as typeof import('test-renderer');
  const root = createRoot();
  await act(async () => root.render(createElement(Host)));
  return {
    get now() {
      return now;
    },
    tell: (what: () => unknown) => tell(what),
    end: () => act(async () => root.unmount()),
  };
}
/** Does it, then lets promises, the database's message (16 ms) and the drawing finish. */
export async function tell(what: () => unknown): Promise<void> {
  const { markTablesChanged } = jest.requireMock('@/db') as typeof import('@/db');
  await act(async () => {
    await what();
    markTablesChanged(['devices', 'settings', 'recents']);
    await new Promise((r) => setTimeout(r, 40));
  });
}
