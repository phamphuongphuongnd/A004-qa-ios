import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

/**
 * Android system Back for a screen that has its own "previous page / step" (S-01 pages, S-02 steps; B-03).
 * `handler` returns true when it stepped back (Back is consumed); false lets Back go on to the navigator / exit.
 * Registered only while `enabled` — pass `useIsFocused()` too: BackHandler is global, so a blurred S-01 under a
 * pushed S-02 must not answer Back.
 */
export function useBackStep(enabled: boolean, handler: () => boolean): void {
  const ref = useRef(handler);
  // Latest handler without re-registering (and without writing the ref during render).
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (!enabled) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => ref.current());
    return () => sub.remove();
  }, [enabled]);
}
