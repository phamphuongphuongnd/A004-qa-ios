/**
 * Background music of a slideshow (§3.3): on this phone or its Bluetooth speaker, never on the TV. expo-audio's playlist
 * loops in native code, so it goes on with the screen off even when JS timers are stopped.
 */
import type { MediaItem } from '@/media/types';

import type { MusicPlayer, MusicState } from './ports';

/** The slice of expo-audio used here (Jest passes a fake). */
export interface PlaylistLike {
  volume: number;
  play(): void;
  pause(): void;
  destroy(): void;
  addListener(event: 'playlistStatusUpdate', listener: (s: { currentIndex: number; playing: boolean }) => void): { remove(): void };
}
export interface AudioEngine {
  createPlaylist(uris: string[]): PlaylistLike;
  /** Plays with the screen off and with the silent switch on; other apps' music stops. */
  prepare(): Promise<void>;
}

/** The phone has no player for an SMB path, and a protected track is silent. */
export const canPlayOnPhone = (t: MediaItem) => !t.locked && !t.uri.startsWith('smb:');

export function createMusicPlayer(engine: AudioEngine, onError?: (e: unknown) => void): MusicPlayer {
  let list: PlaylistLike | null = null;
  let off: { remove(): void } | null = null;
  let tracks: readonly MediaItem[] = [];
  let state: MusicState = { item: null, playing: false, volume: 1 };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<MusicState>) => {
    const next = { ...state, ...patch };
    if (next.item === state.item && next.playing === state.playing && next.volume === state.volume) return;
    state = next;
    listeners.forEach((l) => l());
  };
  const stop = () => {
    off?.remove();
    // `destroy` alone leaves the sound playing on Android until the playlist is garbage collected (emulator: two
    // started tracks after Stop casting): silence it first.
    list?.pause();
    list?.destroy();
    off = list = null;
    tracks = [];
    set({ item: null, playing: false });
  };
  return {
    start(all) {
      stop();
      tracks = all.filter(canPlayOnPhone);
      if (!tracks.length) return;
      engine.prepare().catch((e: unknown) => onError?.(e));
      list = engine.createPlaylist(tracks.map((t) => t.uri));
      list.volume = state.volume;
      off = list.addListener('playlistStatusUpdate', (s) => set({ item: tracks[s.currentIndex] ?? null, playing: s.playing }));
      list.play();
      set({ item: tracks[0]!, playing: true });
    },
    pause() {
      list?.pause();
      if (list) set({ playing: false });
    },
    resume() {
      list?.play();
      if (list) set({ playing: true });
    },
    stop,
    setVolume(volume) {
      const v = Math.max(0, Math.min(1, volume));
      if (list) list.volume = v;
      set({ volume: v });
    },
    getState: () => state,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
