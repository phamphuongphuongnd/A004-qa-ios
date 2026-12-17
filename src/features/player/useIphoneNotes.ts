import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { cast, showsPause, useCast } from '@/state';
import { IS_ANDROID } from '@/ui/platform';

/**
 * iPhone stops an app that is not on the screen, and the TV with it (product.md §3.8). AirPlay is the exception: there the
 * phone itself plays. Android never shows any of this.
 */
export function useIphoneNotes(): { keepOpen: boolean; paused: boolean; resume: () => void } {
  const casting = useCast((s) => s.phase === 'connected' && s.tv?.target.kind !== 'airplay' && s.status !== 'idle' && s.status !== 'finished' && s.status !== 'stopped');
  const [paused, setPaused] = useState(false);
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (IS_ANDROID) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') wasPlaying.current = casting && showsPause(cast().getSnapshot());
      else if (state === 'active' && wasPlaying.current) {
        wasPlaying.current = false;
        setPaused(true);
      }
    });
    return () => sub.remove();
  }, [casting]);
  const resume = () => {
    setPaused(false);
    if (!showsPause(cast().getSnapshot())) cast().play();
    else cast().tryAgain();
  };
  return { keepOpen: !IS_ANDROID && casting && !paused, paused: paused && casting, resume };
}
