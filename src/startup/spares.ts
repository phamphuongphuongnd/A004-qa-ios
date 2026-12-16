/** What stands in for a part that could not start: refuses politely, so casting ends in an error message and not in a crash. */
import type { LanNetwork } from '@/net/types';
import type { PlaybackHost } from '@/playback/types';
import type { FileServer } from '@/server/types';
import { MediaError, type MediaPreparer, type MusicPlayer } from '@/state/ports';

const nothing = () => undefined;
const missing = (what: string) => new Error(`${what} did not start`);

export const noServer: FileServer = {
  start: () => Promise.reject(missing('server')),
  info: () => null,
  publish: () => {
    throw missing('server');
  },
  unpublish: nothing,
  onFetch: () => nothing,
  openPage: () => {
    throw missing('server');
  },
  stop: () => Promise.resolve(),
};

/** Casting works; there is no notification, and the phone may sleep. */
export const noHost: PlaybackHost = {
  start: () => Promise.resolve(),
  update: nothing,
  stop: () => Promise.resolve(),
  onCommand: () => nothing,
  captureVolumeKeys: () => nothing,
};

export const noMedia: MediaPreparer = {
  check: () => Promise.reject(new MediaError('unreadable')),
  prepare: () => Promise.reject(new MediaError('unreadable')),
};

const silence = { item: null, playing: false, volume: 1 };
export const noMusic: MusicPlayer = {
  start: nothing,
  pause: nothing,
  resume: nothing,
  stop: nothing,
  setVolume: nothing,
  getState: () => silence,
  subscribe: () => nothing,
};

export const noNetwork: Pick<LanNetwork, 'wifi' | 'onWifiChange'> = {
  wifi: () => Promise.resolve({ connected: false }),
  onWifiChange: () => nothing,
};
