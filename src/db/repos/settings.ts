import { rawValue } from '../raw';
import { settings } from '../schema';
import type { AppDb } from '../types';

/** S-26 + state the app remembers. Every key has a default, so a missing row is never an error. */
export interface AppSettings {
  onboarded: boolean;
  theme: 'system' | 'light' | 'dark';
  photoQuality: 'standard' | 'high';
  /** Seconds per photo in a slideshow; 0 = Manual, only Previous / Next move on. */
  photoSeconds: 0 | 3 | 5 | 10 | 15 | 30 | 60;
  slideshowShuffle: boolean;
  slideshowRepeat: boolean;
  warnAboutFormats: boolean;
  /** "Don't ask again for this TV" (S-18): ids of remembered devices. */
  formatWarningsOff: string[];
  volumeKeysControlTv: boolean;
  vibrateOnTap: boolean;
  subtitleSize: 'small' | 'medium' | 'large';
  subtitleBackground: 'none' | 'dim' | 'black';
  /** Remote shown first in the Remote tab. */
  currentRemoteId: string | null;
  /** "Turning on may not work…" was said at the first Power of the remote (S-23). */
  powerNoteShown: boolean;
  notificationsAsked: boolean;
  publicWifiNoted: boolean;
  /** Casting was cut while the screen was off: show the battery hint once. */
  batteryHintShown: boolean;
  /** The chip S-02 opened last. */
  librarySource: 'photos' | 'videos' | 'music' | 'network';
  /** S-06, newest first, as typed. The list cuts to 5 and drops doubles itself. */
  recentSearches: string[];
  /** iPhone: the reason for the "local network" question was shown (product.md §6). */
  localNetworkAsked: boolean;
  /** Something was on the TV when the app was last seen. Only castController reads and writes it: `snapshot.batteryHint`. */
  castWasOn: boolean;
  queue: { index: number; positionMs: number; repeat: 'off' | 'all' | 'one'; shuffle: boolean };
}

export const DEFAULT_SETTINGS: AppSettings = {
  onboarded: false,
  theme: 'system',
  photoQuality: 'standard',
  photoSeconds: 5,
  slideshowShuffle: false,
  slideshowRepeat: true,
  warnAboutFormats: true,
  formatWarningsOff: [],
  volumeKeysControlTv: true,
  vibrateOnTap: true,
  subtitleSize: 'medium',
  subtitleBackground: 'dim',
  currentRemoteId: null,
  powerNoteShown: false,
  notificationsAsked: false,
  publicWifiNoted: false,
  batteryHintShown: false,
  librarySource: 'photos',
  recentSearches: [],
  localNetworkAsked: false,
  castWasOn: false,
  queue: { index: 0, positionMs: 0, repeat: 'off', shuffle: false },
};
export type SettingKey = keyof AppSettings;

function parse<K extends SettingKey>(key: K, value: string | undefined): AppSettings[K] {
  if (value === undefined) return DEFAULT_SETTINGS[key];
  try {
    return JSON.parse(value) as AppSettings[K];
  } catch {
    return DEFAULT_SETTINGS[key];
  }
}

export function getSettings(db: AppDb): AppSettings {
  const have = new Map(db.select().from(settings).all().map((r) => [r.key, r.value]));
  return Object.fromEntries(
    (Object.keys(DEFAULT_SETTINGS) as SettingKey[]).map((k) => [k, parse(k, have.get(k))]),
  ) as unknown as AppSettings;
}

/** One value, without reading the others. */
export function getSetting<K extends SettingKey>(db: AppDb, key: K): AppSettings[K] {
  return parse(key, rawValue<string>(db, 'select value from settings where key = ?', [key]));
}

export function setSettings(db: AppDb, patch: Partial<AppSettings>): void {
  for (const [key, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const value = JSON.stringify(v);
    db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }
}
