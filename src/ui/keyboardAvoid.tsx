/**
 * B-47 — the ONE way a form keeps its focused field above the software keyboard. Edge-to-edge Android (Expo SDK 54+,
 * Android 14 on the A13) does not shrink the window for the keyboard, so `windowSoftInputMode=adjustResize` does
 * nothing and `KeyboardAvoidingView` (behavior undefined / "height") is unreliable inside native sheets — the lower
 * fields of "Set up your shop" stayed behind the keypad. Every screen / sheet with fields builds on these two:
 * - `KeyboardAvoid` — root of the form: pads its bottom by the part of it the keyboard covers (measured in window
 *   coordinates, `useKeyboardOverlap`), so the scroll view and a sticky footer end above the keyboard. iOS: exactly the
 *   old `KeyboardAvoidingView behavior="padding"`.
 * - `KeyboardScrollView` — the form's ScrollView: when a `TextField` takes focus or the keyboard opens, scrolls the
 *   field's block (label + box + help / error) into the room above the keyboard. Android only: iOS keeps its own
 *   behaviour (S-11's `useFocusedFieldInView`, the Done bar of keyboardBar.tsx).
 * Both go with `TextField` (it reports focus); a form needs no per-screen code.
 */
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  type ComponentRef,
  type Ref,
} from 'react';
import {
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  type ViewProps,
} from 'react-native';

import { focusScrollDelta, keyboardTop, onFieldFocus, useKeyboardOverlap, type FieldFocusTarget } from './keyboard';
import { IS_ANDROID, IS_IOS } from './platform';

type ViewRef = ComponentRef<typeof View>;
type ScrollRef = ComponentRef<typeof ScrollView>;

/** Pixels of the nearest `KeyboardAvoid` under the keyboard (0 = keyboard down, or not Android). */
const OverlapContext = createContext(0);
export function useAvoidedOverlap(): number {
  return use(OverlapContext);
}

/** Bottom padding of a footer: `idle` (e.g. system navigation inset + 12) while the keyboard is down, `up` once it covers that inset. */
export function useKeyboardAwarePadding(idle: number, up = 12): number {
  return useAvoidedOverlap() > 0 ? up : idle;
}

/** Android: a keyboard that is gone for less than this (a number pad swapped for a text keyboard) does not move the form. */
const HIDE_DELAY_MS = 220;
/** Re-measure after the keyboard showed: a native sheet moves without a JS layout event. */
const SETTLE_MEASURE_MS = [250, 600];

export interface KeyboardAvoidProps extends ViewProps {
  /** Room between the content and the keyboard (Android). */
  keyboardGap?: number;
  /** iOS: "padding" = `KeyboardAvoidingView` (default); "none" = a plain View for a native sheet that iOS lifts itself. */
  ios?: 'padding' | 'none';
}

export function KeyboardAvoid({ keyboardGap, ios = 'padding', ...props }: KeyboardAvoidProps) {
  if (!IS_IOS) return <AndroidAvoid keyboardGap={keyboardGap} {...props} />;
  return ios === 'padding' ? <KeyboardAvoidingView behavior="padding" {...props} /> : <View {...props} />;
}

function AndroidAvoid({ style, keyboardGap = 12, onLayout, children, ...rest }: Omit<KeyboardAvoidProps, 'ios'>) {
  const ref = useRef<ViewRef>(null);
  const keyboard = useKeyboardOverlap(ref, HIDE_DELAY_MS, SETTLE_MEASURE_MS);
  const overlap = keyboard.overlap;
  return (
    <OverlapContext value={overlap}>
      <View
        ref={ref}
        {...rest}
        style={[style, overlap > 0 && { paddingBottom: overlap + keyboardGap }]}
        onLayout={(e) => {
          keyboard.onLayout();
          onLayout?.(e);
        }}
      >
        {children}
      </View>
    </OverlapContext>
  );
}

export type KeyboardScrollViewProps = ScrollViewProps & { ref?: Ref<ScrollRef> };

/** `ScrollView` that scrolls the focused field above the keyboard (Android; a plain ScrollView on iOS). */
export function KeyboardScrollView(props: KeyboardScrollViewProps) {
  return IS_ANDROID ? <AndroidScroll {...props} /> : <ScrollView {...props} />;
}

/** Retry delays after a trigger: the first lets the padding of `KeyboardAvoid` lay out, the others catch a slow keyboard. */
const SETTLE_MS = [90, 350, 800];
/** After a trigger the platform may still scroll the focused EditText itself (flush to the edge, no room for its help / error): a scroll inside this window re-checks the field. */
const ARMED_MS = 1500;

function AndroidScroll({ ref, onScroll, scrollEventThrottle, ...props }: KeyboardScrollViewProps) {
  const scroll = useRef<ScrollRef | null>(null);
  const offset = useRef(0);
  const field = useRef<FieldFocusTarget | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const armedUntil = useRef(0);
  const overlap = useAvoidedOverlap();

  const run = useCallback(() => {
    const target = field.current;
    const view = scroll.current;
    if (!target || !view || !TextInput.State.currentlyFocusedInput()) return;
    const inner = view.getInnerViewRef?.();
    const measure = () => {
      const kb = keyboardTop(Keyboard.metrics?.(), Dimensions.get('screen').height);
      view.measureInWindow((_x, vy, _w, vh) =>
        target.measureInWindow((_fx, fy, _fw, fh) => {
          const delta = focusScrollDelta({ y: fy, height: fh }, { y: vy, height: vh }, kb);
          if (delta !== 0) scroll.current?.scrollTo({ y: Math.max(0, offset.current + delta), animated: true });
        }),
      );
    };
    // Only the scroll view that holds the field reacts (a sheet over a form has its own).
    const rel = target as unknown as { measureLayout?: (to: unknown, ok: () => void, fail: () => void) => void };
    if (inner && rel.measureLayout) rel.measureLayout(inner, measure, () => undefined);
  }, []);

  const schedule = useCallback(() => {
    armedUntil.current = Date.now() + ARMED_MS;
    timers.current.forEach(clearTimeout);
    timers.current = SETTLE_MS.map((ms) => setTimeout(run, ms));
  }, [run]);
  const recheck = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [setTimeout(run, 120)];
  }, [run]);

  useEffect(() => {
    const off = onFieldFocus((target) => {
      field.current = target;
      schedule();
    });
    const sub = Keyboard.addListener('keyboardDidShow', schedule);
    return () => {
      off();
      sub.remove();
      timers.current.forEach(clearTimeout);
    };
  }, [schedule]);

  // The keyboard moved the form's bottom (KeyboardAvoid re-measured) → the field may need another nudge.
  useEffect(() => {
    if (overlap > 0) schedule();
  }, [overlap, schedule]);

  const setRef = useCallback(
    (node: ScrollRef | null) => {
      scroll.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) (ref as { current: ScrollRef | null }).current = node;
    },
    [ref],
  );

  return (
    <ScrollView
      ref={setRef}
      scrollEventThrottle={scrollEventThrottle ?? 32}
      onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
        offset.current = e.nativeEvent.contentOffset.y;
        if (Date.now() < armedUntil.current) recheck();
        onScroll?.(e);
      }}
      {...props}
    />
  );
}
