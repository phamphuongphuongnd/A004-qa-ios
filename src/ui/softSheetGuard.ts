import { useEffect, useRef, useState } from 'react';
import { BackHandler } from 'react-native';

import type { DiscardQuestion } from './discard';

export interface SoftSheetGuardOptions {
  /** Android only: its native formSheet can't be told not to close on a swipe / scrim tap (A009 B-45). */
  enabled: boolean;
  /** Unsaved changes. */
  dirty: boolean;
  /** Leaving on purpose (saved / deleted). */
  released: boolean;
  /** Close the sheet (`router.back()`), after the question. */
  close: () => void;
  /** The sheet went away with unsaved changes without us asking (swipe down / tap outside): keep a draft. */
  onLost: () => void;
}

/**
 * B-45, Android native formSheet route. `usePreventRemove` can't hold a sheet that the native side already started to
 * dismiss: React Navigation logs "removed natively but didn't get removed from JS state" and the sheet stays gone while
 * the JS route lives on (Keep editing then shows nothing). So here nothing is prevented — a swipe or scrim tap just
 * closes the route, cleanly — and what we can still do is (1) ask "Discard changes?" for the closes we see coming
 * (Cancel → `requestClose`, system BACK) and (2) for a close we did not see, hand the form to `onLost` as it goes, so
 * the screen can offer to bring the changes back instead of losing them.
 */
export function useSoftSheetGuard({ enabled, dirty, released, close, onLost }: SoftSheetGuardOptions): DiscardQuestion & { requestClose: () => void } {
  const [asking, setAsking] = useState(false);
  const live = useRef({ dirty, released, leaving: false, close, onLost });
  useEffect(() => {
    live.current.dirty = dirty;
    live.current.released = released;
    live.current.close = close;
    live.current.onLost = onLost;
  });

  const needsAsk = enabled && dirty && !released;
  useEffect(() => {
    if (!needsAsk) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setAsking(true);
      return true;
    });
    return () => sub.remove();
  }, [needsAsk]);

  useEffect(
    () => () => {
      const s = live.current;
      if (enabled && s.dirty && !s.released && !s.leaving) s.onLost();
    },
    [enabled],
  );

  const requestClose = () => {
    if (enabled && live.current.dirty && !live.current.released) setAsking(true);
    else live.current.close();
  };

  return {
    asking,
    keep: () => setAsking(false),
    discard: () => {
      live.current.leaving = true;
      setAsking(false);
      live.current.close();
    },
    requestClose,
  };
}
