import { useRef } from 'react';
import type { GestureResponderEvent, ViewProps } from 'react-native';

import { cast } from '@/state';

const FAR = 40;

/** S-16: swipe the photo left for the next one, right for the one before. Once per swipe. */
export function usePhotoSwipe(on: boolean): ViewProps {
  const from = useRef({ x: 0, y: 0 });
  if (!on) return {};
  return {
    onStartShouldSetResponderCapture: (e: GestureResponderEvent) => {
      from.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      return false;
    },
    onMoveShouldSetResponderCapture: (e: GestureResponderEvent) => {
      const dx = Math.abs(e.nativeEvent.pageX - from.current.x);
      return dx > FAR && dx > 1.5 * Math.abs(e.nativeEvent.pageY - from.current.y);
    },
    onResponderGrant: (e: GestureResponderEvent) => {
      if (e.nativeEvent.pageX < from.current.x) cast().next();
      else cast().previous();
    },
  };
}
