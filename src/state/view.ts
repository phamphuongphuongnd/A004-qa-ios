/** The snapshot in the words of product.md §4.2 and S-12: ONE state of the player, for the mini-player and for S-12 alike. */
import { MANUAL } from '@/queue/photoTimer';
import { currentEntry, hasNext } from '@/queue/queue';

import type { CastSnapshot } from './castTypes';

/**
 * `notConnected` no TV · `ready` connected, the old queue waits for Play · `failed` "Couldn't play", also after three in a
 * row (`problem.tooMany`) · `stoppedOnTv` ended with the TV's own remote or by somebody else · `empty` no queue.
 */
export type PlayerView = 'empty' | 'notConnected' | 'connecting' | 'reconnecting' | 'ready' | 'loading' | 'playing' | 'paused' | 'finished' | 'failed' | 'stoppedOnTv';

/** `useCast(playerView)`. What happened to the connection comes before what happened to the film. */
export function playerView(s: Pick<CastSnapshot, 'phase' | 'tv' | 'status' | 'problem' | 'queue'>): PlayerView {
  if (!currentEntry(s.queue)) return 'empty';
  if (s.phase === 'connecting' || s.phase === 'reconnecting') return s.phase;
  if (s.problem?.code === 'takenOver') return 'stoppedOnTv';
  if (s.phase === 'disconnected') return 'notConnected';
  switch (s.status) {
    case 'idle':
      return 'ready';
    case 'buffering':
      return 'playing';
    case 'stopped':
      return 'failed';
    default:
      return s.status;
  }
}

/** Play / Pause button: true = it shows Pause. */
export const showsPause = (s: Pick<CastSnapshot, 'status'>) => s.status === 'playing' || s.status === 'loading' || s.status === 'buffering';

/** Next can be pressed: there is a next item, or a slideshow on Manual shows its last photo (Next ends it then). */
export const canGoNext = (s: CastSnapshot): boolean =>
  hasNext(s.queue) || (s.photoSeconds === MANUAL && s.queue.entries.length > 1 && currentEntry(s.queue)?.item.kind === 'photo' && (s.status === 'playing' || s.status === 'paused'));
