/**
 * The message at the bottom: which one, how long, how high. `showToast` works anywhere, also outside React. The design draws
 * it from `useToast()`, once at the root and once inside every sheet (a sheet is a window over the app).
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, type LayoutChangeEvent } from 'react-native';

import { IS_ANDROID } from './platform';

export interface Toast {
  message: string;
  /** "Undo". */
  action?: { label: string; onPress: () => void };
  /** Set by the store. */
  id: number;
}

/** product.md §5.0: 3 seconds; with "Undo" a little longer. */
export const TOAST_MS = 3000;
export const TOAST_ACTION_MS = 5000;

let current: Toast | null = null;
const floors: { px: number }[] = [];
let lastId = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const toasts = { get: () => current, floor: () => floors.at(-1)?.px ?? 0 };

/** Replaces the one that is showing. */
export function showToast(message: string, action?: Toast['action']): void {
  current = { message, action, id: ++lastId };
  changed();
}

/** `id`: only if that one is still showing. */
export function hideToast(id?: number): void {
  if (!current || (id !== undefined && current.id !== id)) return;
  current = null;
  changed();
}

/**
 * Height of what stands at the bottom of the screen in front (mini-player + tabs); the toast stays above it. Returns the
 * function that lets go. The newest holder counts: the next screen arrives before the old one has left.
 */
export function holdToastFloor(px: number): () => void {
  const mine = { px };
  floors.push(mine);
  changed();
  return () => {
    const i = floors.indexOf(mine);
    if (i < 0) return;
    floors.splice(i, 1);
    changed();
  };
}

/** For whatever stands at the bottom of a screen: `<View onLayout={useToastFloor()}>`. Only while the screen is in front. */
export function useToastFloor(): (e: LayoutChangeEvent) => void {
  const [height, setHeight] = useState(0);
  useToastFloorOf(height);
  return useCallback((e) => setHeight(Math.round(e.nativeEvent.layout.height)), []);
}

/** The same when the height is known. */
export function useToastFloorOf(px: number): void {
  useFocusEffect(useCallback(() => holdToastFloor(px), [px]));
}

/** What to draw. `act` = the action was tapped. The view needs `accessibilityLiveRegion="polite"`. */
export function useToast() {
  const toast = useSyncExternalStore(subscribe, toasts.get);
  const floor = useSyncExternalStore(subscribe, toasts.floor);
  const act = () => {
    if (!toast) return;
    hideToast(toast.id);
    toast.action?.onPress();
  };
  return { toast, floor, act };
}

/** Once, at the root: takes the message away again. */
export function useToastTimer(): void {
  const toast = useSyncExternalStore(subscribe, toasts.get);
  useEffect(() => (toast ? countDown(toast) : undefined), [toast]);
}

/** Longer for people who use a screen reader or asked Android for more time. */
function countDown({ id, message, action }: Toast): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;
  const base = action ? TOAST_ACTION_MS : TOAST_MS;
  // iPhone has no live regions.
  if (!IS_ANDROID) AccessibilityInfo.announceForAccessibility(action ? `${message}. ${action.label}` : message);
  void (async () => {
    let ms = base;
    try {
      if (await AccessibilityInfo.isScreenReaderEnabled()) ms = Math.max(base * 2, 10_000);
      if (IS_ANDROID) ms = Math.max(ms, await AccessibilityInfo.getRecommendedTimeoutMillis(base));
    } catch {
      // The usual time, then.
    }
    if (!gone) timer = setTimeout(() => hideToast(id), ms);
  })();
  return () => {
    gone = true;
    clearTimeout(timer);
  };
}
