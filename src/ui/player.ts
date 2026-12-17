/**
 * The parts that follow the TV, without a look: mini-player, seek bar, volume, TV button. Each hook goes into its OWN small
 * component, so that what changes every second is drawn alone (product.md §4.2, S-12).
 */
import { useEffect, useRef, useState } from 'react';
import { AppState, type GestureResponderEvent, type ViewProps } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { currentEntry, hasNext } from '@/queue/queue';
import { router } from '@/services/router';
import { cast, playerView, showsPause, useCast, usePosition, type CastPhase, type CastSnapshot, type PlayerView } from '@/state';

import { formatClock, fraction } from './format';
import { useSlider } from './useSlider';
import { showToast } from './toasts';
import { openTvPicker } from './tvPicker';

// ---------------------------------------------------------------- TV button

/** Words on the button and what is spoken. `waiting` = with a spinner. */
export function tvButtonText(phase: CastPhase, name: string | null): { word: string; spoken: string; waiting: boolean } {
  const tv = name ?? 'TV';
  switch (phase) {
    case 'disconnected':
      return { word: t('tvButton.connect'), spoken: t('a11y.tvOff'), waiting: false };
    case 'connecting':
      return { word: t('tvButton.connecting'), spoken: t('a11y.tvConnecting', { tv }), waiting: true };
    case 'connected':
      return { word: tv, spoken: t('a11y.tvOn', { tv }), waiting: false };
    case 'reconnecting':
      return { word: t('tvButton.reconnecting'), spoken: t('a11y.tvReconnecting', { tv }), waiting: true };
  }
}

/** In every header of Library and Saved. A tap opens S-10. */
export function useTvButton() {
  const phase = useCast((s) => s.phase);
  const name = useCast((s) => s.tv?.name ?? s.connectingTo);
  return { phase, name, ...tvButtonText(phase, name), open: openTvPicker };
}

// ---------------------------------------------------------------- mini-player

/** The line under the name: the ten states of product.md §4.2. */
export function miniLine(s: Pick<CastSnapshot, 'phase' | 'tv' | 'status' | 'problem' | 'queue'>): string {
  const tv = s.tv?.name ?? '';
  switch (playerView(s)) {
    case 'empty':
      return '';
    case 'notConnected':
      return t('player:s12.notConnected');
    case 'connecting':
      return t('tvButton.connecting');
    case 'reconnecting':
      return t('tvButton.reconnecting');
    case 'ready':
      return t('player:s12.ready', { tv });
    case 'loading':
      return t('player:s12.loading');
    case 'paused':
      return t('player:s12.pausedOn', { tv });
    case 'finished':
      return t('player:s12.finished');
    case 'failed':
      return t('player:s12.cantPlay');
    case 'stoppedOnTv':
      return t('player:s12.stoppedOnTv');
    case 'playing': {
      const { entries, index } = s.queue;
      return entries[index]?.item.kind === 'photo' && entries.length > 1 ? `${t('player:s12.photoOf', { n: index + 1, total: entries.length })} · ${tv}` : tv;
    }
  }
}

export interface MiniPlayerState {
  item: MediaItem;
  /** The state in one word, for the little sign beside `line`. */
  view: PlayerView;
  line: string;
  /** Draw Pause, not Play. */
  pause: boolean;
  next: boolean;
  /** Draw the thin line (`useProgress`); a photo has none. */
  progress: boolean;
  open: () => void;
  toggle: () => void;
  goNext: () => void;
}

/** null = no queue, nothing to draw. Changes only when one of these changes, never by the second. */
export function useMiniPlayer(): MiniPlayerState | null {
  const item = useCast((s) => currentEntry(s.queue)?.item ?? null);
  const line = useCast(miniLine);
  const view = useCast(playerView);
  const pause = useCast(showsPause);
  const next = useCast((s) => hasNext(s.queue));
  if (!item) return null;
  return { item, view, line, pause, next, progress: item.kind !== 'photo', open: openPlayer, toggle: togglePlay, goNext: () => void cast().next() };
}
export const openPlayer = () => router.push('/player');
/** Play / Pause anywhere: asks for a TV when there is none. */
export function togglePlay(): void {
  if (cast().togglePlay() === 'needsTv') openTvPicker();
}

/** 0…1, for the thin line of the mini-player. */
export function useProgress(): number {
  const { positionMs, durationMs } = usePosition(1000);
  return fraction(positionMs, durationMs);
}

/** A finger going up this far opens the player. */
const PULL = 24;

/** Spread on the View around the mini-player; the buttons inside go on working. */
export function usePullUp(onPull: () => void): ViewProps {
  const from = useRef({ x: 0, y: 0 });
  return {
    onStartShouldSetResponderCapture: (e: GestureResponderEvent) => {
      from.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      return false;
    },
    onMoveShouldSetResponderCapture: (e: GestureResponderEvent) => {
      const up = from.current.y - e.nativeEvent.pageY;
      return up > PULL && up > Math.abs(e.nativeEvent.pageX - from.current.x);
    },
    onResponderGrant: () => onPull(),
  };
}

// ---------------------------------------------------------------- seek bar, volume

/** `at` (0…1), `bar` (touch), the two times; `dragging`: the time under the finger is `time`. */
export function useSeekBarOf({ positionMs, durationMs, locked, onSeek, knob }: { positionMs: number; durationMs: number | undefined; locked?: boolean; onSeek: (ms: number) => void; knob?: number }) {
  const total = durationMs ?? 0;
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag === null ? positionMs : drag * total;
  const time = formatClock(shown);
  const off = locked || !total;
  const slider = useSlider({
    value: fraction(positionMs, total),
    label: t('player:s12.position'),
    valueText: total ? t('a11y.positionOf', { at: time, total: formatClock(total) }) : time,
    // Ten seconds a step, as the buttons of S-12.
    step: total ? 10_000 / total : 0,
    locked: off,
    why: t('player:s12.noSeek'),
    knob,
    onDrag: setDrag,
    onCommit: (v) => onSeek(Math.round(v * total)),
  });
  return { ...slider, time, total: formatClock(durationMs), locked: off };
}

/** S-12: follows the TV by itself. Not for photos ("3 of 24"). */
export function useSeekBar(knob?: number) {
  const position = usePosition();
  const locked = useCast((s) => s.phase === 'connected' && s.tv?.capabilities.seek === false);
  return useSeekBarOf({ ...position, locked, onSeek: (ms) => void cast().seek(ms), knob });
}

/** S-12: the TV's volume. `own` = "This TV controls its own volume." in place of the bar. */
export function useVolumeBar(knob?: number) {
  const volume = useCast((s) => s.volume);
  const muted = useCast((s) => s.muted);
  const own = useCast((s) => !!s.tv && !s.tv.capabilities.volume);
  const value = muted ? 0 : (volume ?? 0);
  const noTv = useCast((s) => !s.tv);
  const why = t(noTv ? 'player:s12.notConnected' : 'player:s12.ownVolume');
  const set = (v: number) => cast().setVolume(v);
  const locked = noTv || own || volume === undefined;
  const slider = useSlider({ value, label: t('player:s12.volume'), valueText: `${Math.round(value * 100)} %`, locked, why, knob, onCommit: set, onDrag: (v) => v !== null && set(v) });
  return { ...slider, locked, own, why, muted, muteLabel: t(muted ? 'player:s12.unmute' : 'player:s12.mute'), toggleMute: () => cast().setMuted(!muted) };
}

// ---------------------------------------------------------------- once, at the root

/** "Sleep timer ended. Casting stopped.": said when the person is back in the app, not while the screen is off. */
export function useCastNotices(): void {
  const notice = useCast((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const say = () => {
      showToast(t('toast.sleepEnded'));
      cast().clearNotice();
    };
    if (AppState.currentState !== 'background') return say();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && say());
    return () => sub.remove();
  }, [notice]);
}
