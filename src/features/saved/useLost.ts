/** The lost items of one screen: looked for each time it comes to the front, and again for the one that is tapped. */
import { useCallback, useEffect, useRef, useState } from 'react';

import { useFront } from '@/features/library/useLibraryList';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { showToast } from '@/ui/toasts';

import { findLost, type Lost } from './lost';

export type LostItems = ReadonlyMap<string, Lost>;
export const lostWords = (lost: Lost | undefined) => (lost && t(lost === 'gone' ? 'item.fileNotFound' : 'item.serverOffline'));

/** Answers come one by one, up to 5,000 of them: the list is drawn again at most this often. */
const TOGETHER_MS = 250;

export function useLost(items: readonly MediaItem[]) {
  const [lost, setLost] = useState<LostItems>(() => new Map());
  const now = useRef(items);
  useEffect(() => {
    now.current = items;
  });
  const apply = useCallback((answers: ReadonlyMap<string, Lost | null>) => {
    setLost((before) => {
      if ([...answers].every(([key, l]) => (before.get(key) ?? null) === l)) return before;
      const next = new Map(before);
      for (const [key, l] of answers) {
        if (l) next.set(key, l);
        else next.delete(key);
      }
      return next;
    });
  }, []);

  useFront(
    useCallback(() => {
      const stop = new AbortController();
      let waiting = new Map<string, Lost | null>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const flush = () => {
        timer = undefined;
        const answers = waiting;
        waiting = new Map();
        apply(answers);
      };
      void findLost(now.current, stop.signal, (key, l) => {
        waiting.set(key, l);
        timer ??= setTimeout(flush, TOGETHER_MS);
      });
      return () => {
        stop.abort();
        clearTimeout(timer);
      };
    }, [apply]),
  );

  return {
    lost,
    /** `work()` unless the item is still lost: then a toast says why. A server that was turned on again is found here. */
    ifThere: async (item: MediaItem, work: () => void) => {
      if (lost.has(item.key)) {
        let why: Lost | null = null;
        await findLost([item], new AbortController().signal, (_, l) => void (why = l));
        apply(new Map([[item.key, why]]));
        if (why) return showToast(lostWords(why)!);
      }
      work();
    },
  };
}
