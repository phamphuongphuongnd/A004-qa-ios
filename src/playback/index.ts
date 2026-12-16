import { AppRegistry, Platform } from 'react-native';

import { createPlaybackHost } from './host';
import { nativePlayback } from './native';
import type { PlaybackHost } from './types';

let host: PlaybackHost | null = null;

/** The app's one PlaybackHost (`CastDeps.host`). A function, so nothing native loads before it is needed. */
export function playbackHost(): PlaybackHost {
  host ??= createPlaybackHost({
    native: nativePlayback(),
    registerTask: (name, task) => {
      if (Platform.OS === 'android') AppRegistry.registerHeadlessTask(name, () => task);
    },
    onError: (where, error) => console.warn(`[playback] ${where}:`, error instanceof Error ? error.message : error),
  });
  return host;
}
