import { AppRegistry, Platform } from 'react-native';

import { setNativeTimers } from '@/platform/timers';

import { createPlaybackHost } from './host';
import { nativePlayback } from './native';
import type { PlaybackHost } from './types';

let host: PlaybackHost | null = null;

/** The app's one PlaybackHost (`CastDeps.host`). A function, so nothing native loads before it is needed. */
export function playbackHost(): PlaybackHost {
  if (host) return host;
  const native = nativePlayback();
  // Timers of casting that do not stop in the background (src/platform/timers.ts). Builds before 18/12 lack them.
  const { setTimer, clearTimer } = native;
  if (Platform.OS === 'android' && setTimer && clearTimer) {
    setNativeTimers({ setTimer: (id, ms) => setTimer.call(native, id, ms), clearTimer: (id) => clearTimer.call(native, id), addListener: (e, l) => native.addListener(e, l) });
  }
  host = createPlaybackHost({
    native,
    registerTask: (name, task) => {
      if (Platform.OS === 'android') AppRegistry.registerHeadlessTask(name, () => task);
    },
    onError: (where, error) => console.warn(`[playback] ${where}:`, error instanceof Error ? error.message : error),
  });
  return host;
}
