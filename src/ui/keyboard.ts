/**
 * Keyboard room for the bottom `Sheet` (copied from A008-evenlease, B-72d). `KeyboardAvoidingView` (behavior "height") inside the sheet's Modal
 * squeezed the sheet on a landscape tablet until its scroll area had no height left: the banner and "Type it again"
 * of S-22 "Set a backup password" were drawn 0 high. Here:
 * - the overlap is measured in window coordinates and re-measured when the sheet's root changes size, so a window the
 *   system already shrank above the keyboard is not shrunk a second time; the keyboard top is the higher of the two
 *   values Android reports (Samsung edge-to-edge reports `screenY` wrong — same rule as S-15's SheetFrame, B-48);
 * - with the keyboard up the navigation-bar inset is not padded (the keyboard covers it);
 * - when what is left is too short for title + fields + footer, the footer scrolls with the fields (`compact`) so the
 *   fields always keep their height.
 */
import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Dimensions, Keyboard, View, type KeyboardMetrics } from 'react-native';

import { IS_IOS } from './platform';

type ViewRef = ComponentRef<typeof View>;

/** Pixels of `frame` (window coordinates) hidden by the keyboard. */
export function keyboardOverlap(frame: { y: number; height: number }, keyboard: { screenY: number; height: number }, screenHeight: number): number {
  const top = Math.min(keyboard.screenY, screenHeight - keyboard.height);
  return Math.max(0, Math.round(frame.y + frame.height - top));
}

/** Below this much room (dp, under the status bar and above the keyboard) the sheet's footer scrolls with its body. */
export const SHEET_COMPACT_ROOM = 440;

export interface SheetRoom {
  /** Space between the sheet's bottom edge and the window's bottom (the keyboard). */
  keyboardSpace: number;
  maxHeight: number;
  paddingBottom: number;
  compact: boolean;
}

/** Height budget of a bottom sheet in a full-screen Modal of `windowHeight`, `overlap` px of it under the keyboard. */
export function sheetRoom(windowHeight: number, overlap: number, insets: { top: number; bottom: number }): SheetRoom {
  if (overlap <= 0) {
    // B-106: never above the status bar / notch (SE at AX3: 92 % of the window still reached under it).
    const maxHeight = Math.min(Math.round(windowHeight * 0.92), windowHeight - insets.top - 16);
    return { keyboardSpace: 0, maxHeight, paddingBottom: Math.max(insets.bottom, 8) + 20, compact: maxHeight < SHEET_COMPACT_ROOM };
  }
  const room = Math.max(0, windowHeight - overlap - insets.top - 8);
  return { keyboardSpace: overlap, maxHeight: room, paddingBottom: 12, compact: room < SHEET_COMPACT_ROOM };
}

/**
 * Keyboard overlap of the view behind `ref` (call `onLayout` from that view's onLayout). `hideDelayMs`: wait this long
 * before treating a "keyboard hidden" event as real — switching between a number pad and a text keyboard sends hide then
 * show, and a native sheet that shrank and grew back in between ended up mis-placed or gone (B-47, S-18).
 * `settleMs`: measure again this long after the keyboard showed — a native sheet moves with no JS layout event, so the
 * first measure can be taken mid-animation.
 */
export function useKeyboardOverlap(
  ref: RefObject<ViewRef | null>,
  hideDelayMs = 0,
  settleMs: readonly number[] = [],
): { overlap: number; onLayout: () => void } {
  const [overlap, setOverlap] = useState(0);
  const keyboard = useRef<KeyboardMetrics | null>(null);
  const measure = useCallback(() => {
    const kb = keyboard.current;
    if (!kb) return setOverlap(0);
    ref.current?.measureInWindow((_x: number, y: number, _w: number, height: number) =>
      setOverlap(keyboardOverlap({ y, height }, kb, Dimensions.get('screen').height)),
    );
  }, [ref]);
  useEffect(() => {
    // Already up when the sheet opens (a field of the screen behind had focus).
    if (Keyboard.isVisible?.()) {
      keyboard.current = Keyboard.metrics?.() ?? null;
      measure();
    }
    const ios = IS_IOS;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let settle: ReturnType<typeof setTimeout>[] = [];
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      clearTimeout(hideTimer);
      keyboard.current = e.endCoordinates;
      measure();
      settle.forEach(clearTimeout);
      settle = settleMs.map((ms) => setTimeout(measure, ms));
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => {
      const gone = () => {
        keyboard.current = null;
        setOverlap(0);
      };
      if (hideDelayMs > 0) hideTimer = setTimeout(gone, hideDelayMs);
      else gone();
    });
    return () => {
      clearTimeout(hideTimer);
      settle.forEach(clearTimeout);
      show.remove();
      hide.remove();
    };
  }, [measure, hideDelayMs, settleMs]);
  return { overlap, onLayout: measure };
}

// ---- B-47: one mechanism for every form (Android) ------------------------------------------------------------------
// Edge-to-edge Android (Expo SDK 54+, Android 14 A13 …) does NOT shrink the window for the keyboard, so `adjustResize`
// does nothing and a form's lower fields stayed behind the keyboard. `KeyboardAvoid` + `KeyboardScrollView`
// (keyboardAvoid.tsx) pad the form's bottom by the measured overlap and scroll the focused field's block (label + box +
// help / error) into the room left. `TextField` reports its focus here; the pure maths below is unit-tested.

type Frame = { y: number; height: number };

/** Top of the keyboard in window coordinates (the higher of the two values Android reports), null when it is down. */
export function keyboardTop(keyboard: { screenY: number; height: number } | null | undefined, screenHeight: number): number | null {
  return keyboard && keyboard.height > 0 ? Math.min(keyboard.screenY, screenHeight - keyboard.height) : null;
}

/** Room kept above / below the field block inside the visible part of the scroll view (dp). */
export const FOCUS_MARGIN = 16;

/**
 * How far to scroll (positive = further down the content) so `field` (window coordinates) sits inside the visible part
 * of `view`: its bottom edge above the keyboard (`kbTop`, null = down), its top edge below the view's top. A block taller
 * than the room is aligned to the top so the input (right under the label) stays in sight. 0 = already visible.
 */
export function focusScrollDelta(field: Frame, view: Frame, kbTop: number | null, margin = FOCUS_MARGIN): number {
  const top = view.y + margin;
  const bottom = Math.min(view.y + view.height, kbTop ?? Infinity) - margin;
  const fieldBottom = field.y + field.height;
  if (field.height > bottom - top) return Math.round(field.y - top);
  if (fieldBottom > bottom) return Math.round(fieldBottom - bottom);
  if (field.y < top) return Math.round(field.y - top);
  return 0;
}

export interface FieldFocusTarget {
  measureInWindow: (cb: (x: number, y: number, width: number, height: number) => void) => void;
}
type FocusListener = (target: FieldFocusTarget) => void;
const focusListeners = new Set<FocusListener>();
/** A form field took focus; `target` is its whole block (label + box + help / error). */
export function reportFieldFocus(target: FieldFocusTarget | null | undefined) {
  if (target) focusListeners.forEach((l) => l(target));
}
export function onFieldFocus(listener: FocusListener): () => void {
  focusListeners.add(listener);
  return () => {
    focusListeners.delete(listener);
  };
}
