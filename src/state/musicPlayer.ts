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
  addListener(event: 'playlistStatusUpdate', listener: (s: PlaylistStatus) => void): { remove(): void };
}
/** What expo-audio tells; `isLoaded` / `isBuffering` missing = true / false (older fakes). */
export interface PlaylistStatus {
  currentIndex: number;
  playing: boolean;
  isLoaded?: boolean;
  isBuffering?: boolean;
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
  const keys = new Set<() => void>();
  const set = (patch: Partial<MusicState>) => {
    const next = { ...state, ...patch };
    if (next.item === state.item && next.playing === state.playing && next.volume === state.volume) return;
    state = next;
    listeners.forEach((l) => l());
  };
  /** What the app wants, what the playlist last said it does, and a command it has not confirmed yet. */
  let wanted = false;
  let told: boolean | undefined;
  let settling: boolean | null = null;
  let commands = 0;
  const command = (play: boolean) => {
    wanted = play;
    commands++;
    if (!list) return;
    settling = (settling ?? told) === play ? null : play;
    if (play) list.play();
    else list.pause();
  };
  /**
   * The playlist has a media session of its own (expo-audio). While the phone is silent Android gives the Play / Pause of
   * a Bluetooth headset or the lock screen to it, not to the cast (L-10): the music then starts over a video, or stops
   * while the photos go on. Such a turn is handed on as Play / Pause of the cast, and the music goes back to what the app
   * wants. Only a change nobody asked for counts: reports before a command is confirmed are late ones.
   */
  const heard = (s: PlaylistStatus) => {
    if (s.isLoaded === false || s.isBuffering) return;
    if (settling !== null) {
      if (s.playing === settling) [settling, told] = [null, s.playing];
      return;
    }
    const turned = told !== undefined && s.playing !== told;
    told = s.playing;
    if (!turned || s.playing === wanted || !list) return;
    const before = commands;
    keys.forEach((k) => k());
    if (commands === before) command(wanted);
  };
  const stop = () => {
    off?.remove();
    // `destroy` alone leaves the sound playing on Android until the playlist is garbage collected (emulator: two
    // started tracks after Stop casting): silence it first.
    list?.pause();
    list?.destroy();
    off = list = null;
    tracks = [];
    wanted = false;
    told = undefined;
    settling = null;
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
      off = list.addListener('playlistStatusUpdate', (s) => {
        set({ item: tracks[s.currentIndex] ?? null, playing: s.playing });
        heard(s);
      });
      command(true);
      set({ item: tracks[0]!, playing: true });
    },
    pause() {
      command(false);
      if (list) set({ playing: false });
    },
    resume() {
      if (list) command(true);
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
    onKeys(k) {
      keys.add(k);
      return () => void keys.delete(k);
    },
  };
}
