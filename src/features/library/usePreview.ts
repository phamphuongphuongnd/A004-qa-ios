/** S-19 "View on phone": which item, and why it cannot be shown. The player and the zoom belong to the screen. */
import { useState } from 'react';

import { db, isFavorite, useLive } from '@/db';
import type { MediaItem } from '@/media/types';
import { itemStillOpens } from '@/sources/files';
import { useCast } from '@/state';

import { castItems, favorite } from './actions';
import { showInViewer, useViewing } from './viewing';

/** `format` "This phone can't preview this file. You can still try casting it." · E-08 the file is gone · E-07 the server is off. */
export type PreviewTrouble = 'format' | 'E-07' | 'E-08';

export async function troubleWith(item: MediaItem): Promise<PreviewTrouble> {
  const opens = await itemStillOpens(item);
  return opens === 'gone' ? 'E-08' : opens === 'unreachable' ? 'E-07' : 'format';
}

export function usePreview() {
  const viewing = useViewing();
  const item = viewing?.items[viewing.index] ?? null;
  const [trouble, setTrouble] = useState<{ key: string; why: PreviewTrouble } | null>(null);
  const key = item?.key ?? '';
  const liked = useLive(() => !!key && isFavorite(db, key), [key], ['favorites']);
  /** For "Cast to Living Room TV". */
  const tvName = useCast((s) => (s.phase === 'connected' || s.phase === 'reconnecting' ? (s.tv?.name ?? null) : null));
  return {
    item,
    items: viewing?.items ?? [],
    index: viewing?.index ?? 0,
    show: showInViewer,
    liked,
    like: () => item && favorite(item),
    tvName,
    /** The whole list from here on becomes the queue. */
    cast: () => (viewing && item ? castItems(viewing.items, { startIndex: viewing.index }) : 'empty'),
    trouble: trouble?.key === key ? trouble.why : null,
    /** The picture or the player reported an error. */
    failed: async (which: MediaItem) => setTrouble({ key: which.key, why: await troubleWith(which) }),
    /** "Try again". */
    retry: () => setTrouble(null),
  };
}
