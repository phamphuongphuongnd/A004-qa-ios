/** A bar to drag (seek bar, volume): touch and screen reader, no look. Spread `bar` on the touch area, 48 dp high. */
import { useRef, useState } from 'react';
import type { GestureResponderEvent, ViewProps } from 'react-native';

import { showToast } from './toasts';

/** So far a finger may slip and it is still a tap. */
const SLOP = 5;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** Part of the bar under the finger. `knob`: its middle runs from edge to edge, so it never hangs over. */
export const partAt = (x: number, width: number, knob = 0) => (width > knob ? clamp((x - knob / 2) / (width - knob)) : 0);

export interface SliderOptions {
  /** 0…1. */
  value: number;
  /** Finger lifted, or one step of the screen reader. */
  onCommit: (value: number) => void;
  /** While dragging; `null` when the drag ended or was taken away. */
  onDrag?: (value: number | null) => void;
  /** Spoken name ("TV volume") and value ("12:40 of 48:05"). */
  label: string;
  valueText: string;
  /** One swipe up or down of the screen reader. */
  step?: number;
  /** The TV does not let it move; a tap says `why`. */
  locked?: boolean;
  why?: string;
  /** Width of the knob. */
  knob?: number;
}

/** `at`: where to draw the bar, under the finger while `dragging`. Views inside `bar` need `pointerEvents="none"`. */
export function useSlider({ value, onCommit, onDrag, label, valueText, step = 0.05, locked, why, knob = 0 }: SliderOptions): { at: number; dragging: boolean; bar: ViewProps } {
  const width = useRef(0);
  const touch = useRef<{ x: number; y: number; is: 'tap' | 'drag' | 'scroll' }>({ x: 0, y: 0, is: 'tap' });
  const [drag, setDrag] = useState<number | null>(null);

  const move = (e: GestureResponderEvent) => {
    const next = partAt(e.nativeEvent.locationX, width.current, knob);
    setDrag(next);
    onDrag?.(next);
    return next;
  };
  const end = () => {
    if (touch.current.is !== 'drag') return;
    setDrag(null);
    onDrag?.(null);
  };
  return {
    at: clamp(drag ?? value),
    dragging: drag !== null,
    bar: {
      accessible: true,
      accessibilityRole: 'adjustable',
      accessibilityLabel: label,
      accessibilityValue: { text: valueText },
      accessibilityState: { disabled: !!locked },
      accessibilityHint: locked ? why : undefined,
      accessibilityActions: locked ? undefined : [{ name: 'increment' }, { name: 'decrement' }],
      onAccessibilityAction: (e) => onCommit(clamp(value + (e.nativeEvent.actionName === 'increment' ? step : -step))),
      onLayout: (e) => {
        width.current = e.nativeEvent.layout.width;
      },
      onStartShouldSetResponder: () => true,
      onResponderTerminationRequest: () => touch.current.is !== 'drag',
      onResponderGrant: (e) => {
        touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, is: 'tap' };
        return true; // Android: a list underneath must not take the finger away half-way.
      },
      onResponderMove: (e) => {
        const from = touch.current;
        if (from.is === 'tap') {
          const dx = Math.abs(e.nativeEvent.pageX - from.x);
          const dy = Math.abs(e.nativeEvent.pageY - from.y);
          if (Math.max(dx, dy) < SLOP) return;
          // Up or down is somebody scrolling past the bar: the volume must not jump.
          from.is = dx >= dy && !locked ? 'drag' : 'scroll';
        }
        if (from.is === 'drag') move(e);
      },
      onResponderRelease: (e) => {
        if (touch.current.is === 'scroll') return;
        if (locked) {
          if (why) showToast(why);
          return;
        }
        touch.current.is = 'drag';
        onCommit(move(e));
        end();
      },
      onResponderTerminate: end,
    },
  };
}
