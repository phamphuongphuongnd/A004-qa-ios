import { useRef } from 'react';
import type { GestureResponderEvent, ViewProps } from 'react-native';

/** A finger going down this far folds the player away (product.md §4.1). */
const PULL = 48;

/** Spread on the header and the picture; buttons inside go on working. */
export function usePullDown(onPull: () => void): ViewProps {
  const from = useRef({ x: 0, y: 0 });
  return {
    onStartShouldSetResponderCapture: (e: GestureResponderEvent) => {
      from.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      return false;
    },
    onMoveShouldSetResponderCapture: (e: GestureResponderEvent) => {
      const down = e.nativeEvent.pageY - from.current.y;
      return down > PULL && down > 1.5 * Math.abs(e.nativeEvent.pageX - from.current.x);
    },
    onResponderGrant: () => onPull(),
  };
}
