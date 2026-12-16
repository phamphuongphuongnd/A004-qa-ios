import { createAudioPlaylist, setAudioModeAsync } from 'expo-audio';

import type { AudioEngine } from './musicPlayer';

export const phoneAudio: AudioEngine = {
  createPlaylist: (uris) => createAudioPlaylist({ sources: uris.map((uri) => ({ uri })), loop: 'all' }),
  prepare: () => setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }),
};
