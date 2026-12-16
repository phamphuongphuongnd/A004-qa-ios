/**
 * What screens use: `initRemotes` once at start-up, `remotes()` in event handlers, `useRemote((s) => …)` to read,
 * `useRemoteScreen()` in S-23. See docs/lanes/L5.md.
 */
import { CryptoDigestAlgorithm, digest, getRandomBytes } from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { db, forgetDevice, getDevice, getSettings, rememberRemote, setSettings } from '@/db';
import type { LanNetwork } from '@/net/types';

import { createAndroidTvRemote } from './androidtv';
import { createWire } from './link/link';
import { nativeTls } from './link/native';
import { createLgRemote } from './lg';
import { RemoteManager, type RemoteSnapshot } from './manager';
import { createSamsungRemote } from './samsung';
import { readSecret, type RemoteDeps, type RemoteHttp } from './shared';

export { homeIp, SEARCH_MS, WAKE_MS } from './manager';
export type { PairingState, RemoteManager, RemoteSnapshot, RemoteStatus, SearchState, WakeState } from './manager';
export { touchpad, TOUCHPAD_IDLE } from './touchpad';
export type { Finger, TouchpadAction, TouchpadState } from './touchpad';
export * from './types';

let manager: RemoteManager | null = null;

/** Once, after the database is migrated. `net` = lanNetwork(), `http` = lanHttp() of src/net. */
export function initRemotes({ net, http }: { net: LanNetwork; http: RemoteHttp }): RemoteManager {
  if (manager) return manager;
  if (!nativeTls) throw new Error('modules/tvbeam-tls is not in this build');
  const deps: RemoteDeps = {
    net,
    http,
    wire: createWire({
      native: nativeTls,
      sha256: async (bytes) => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes))),
      random: getRandomBytes,
    }),
    onSecret: (device, secret) => manager?.keepSecret(device, secret),
  };
  // Only while the phone is unlocked, and never carried to another phone: the TV knows this one.
  const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const made = new RemoteManager({
    providers: [createSamsungRemote(deps), createLgRemote(deps), createAndroidTvRemote(deps)],
    net,
    store: {
      get: (id) => getDevice(db, id)?.remote ?? null,
      remember: (device) => rememberRemote(db, device, Date.now()).id,
      forget: (id) => forgetDevice(db, id, 'remote'),
      current: () => getSettings(db).currentRemoteId,
      setCurrent: (id) => setSettings(db, { currentRemoteId: id }),
    },
    secrets: {
      get: (key) => SecureStore.getItemAsync(key, options),
      set: (key, value) => SecureStore.setItemAsync(key, value, options),
      remove: (key) => SecureStore.deleteItemAsync(key, options),
    },
    wake: (macs, ip) => deps.wire.wake(macs, ip),
    macsOf: (secret) => {
      try {
        return readSecret(secret).macs ?? [];
      } catch {
        return [];
      }
    },
  });
  manager = made;
  AppState.addEventListener('change', (s) => made.setActive(s !== 'background'));
  return made;
}

/** For event handlers: `remotes().holdStart('up')`. */
export function remotes(): RemoteManager {
  if (!manager) throw new Error('initRemotes has not run');
  return manager;
}

/** Re-renders only when the picked value changes. Pick a value that is IN the snapshot, do not build a new object. */
export function useRemote<T>(pick: (s: RemoteSnapshot) => T): T {
  'use no memo';
  const m = remotes();
  return useSyncExternalStore(m.subscribe, () => pick(m.getSnapshot()));
}

/** In S-23: connects while the screen is in front, hangs up when it leaves. */
export function useRemoteScreen(): void {
  useFocusEffect(useCallback(() => remotes().attach(), []));
}
