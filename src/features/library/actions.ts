/** What a tap does with items of any list: cast, queue, favorites, and the toast that goes with it (product.md §3.1, §5.0). */
import { addFavorites, db, toggleFavorite } from '@/db';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { QUEUE_LIMIT } from '@/queue/queue';
import { openFromFiles } from '@/sources/files';
import { cast, type CastOptions, type CastResult } from '@/state';
import { addedText } from '@/ui/say';
import { showToast } from '@/ui/toasts';
import { openTvPicker } from '@/ui/tvPicker';

import type { ListLoader } from './listLoader';
import { PATIENCE_MS } from './useBusy';
import { extendViewing, prepareSlideshow, viewingNow, viewOnPhone } from './viewing';

/** A TV is there, or is coming back by itself. */
const hasTv = () => ['connected', 'reconnecting'].includes(cast().getSnapshot().phase);

/** The list becomes the queue. Without a TV: S-10 opens, and it plays once one is connected. */
export function castItems(items: readonly MediaItem[], options: CastOptions = {}, total = items.length): CastResult['result'] {
  const { result, truncated } = cast().cast(items, options);
  if (result === 'locked') showToast(t('toast.allProtected'));
  else if (truncated || (result !== 'empty' && total > QUEUE_LIMIT)) showToast(t('toast.limit'));
  if (result === 'needsTv') openTvPicker();
  return result;
}

const photosOnly = (items: readonly MediaItem[]) => items.length > 1 && items.every((i) => i.kind === 'photo');

/** "Cast all", and "Cast" on several chosen items: photos only → S-15, anything else plays at once (S-03). */
export function castMany(items: readonly MediaItem[], total = items.length): void {
  if (!photosOnly(items)) return void castItems(items, {}, total);
  prepareSlideshow(items);
  if (total > QUEUE_LIMIT) showToast(t('toast.limit'));
}

// The card that was tapped, while the rest of a long list is still read. Only when that takes a while.
let waitingFor: string | null = null;
const waitListeners = new Set<() => void>();
const wait = (key: string | null) => {
  waitingFor = key;
  waitListeners.forEach((l) => l());
};
/** Key of the card to draw a spinner on. */
export const tappedItem = {
  get: () => waitingFor,
  subscribe: (l: () => void) => {
    waitListeners.add(l);
    return () => void waitListeners.delete(l);
  },
};

/** A tap on one item: plays it with the rest of its list behind it; without a TV it is shown on the phone (S-19). */
export async function openItem(loader: Pick<ListLoader, 'all' | 'get'>, key: string): Promise<void> {
  const at = loader.get().items.findIndex((i) => i.key === key);
  const tapped = loader.get().items[at];
  if (!tapped) return;
  if (tapped.locked) return showToast(t('item.protectedReason'));
  if (!hasTv()) {
    viewOnPhone(loader.get().items, at);
    const shown = viewingNow();
    // Swiping and "Cast" there must reach the whole list too.
    return extendViewing(shown, (await loader.all(at)).items);
  }
  return castFrom(loader, tapped);
}

/** The list from this item on; without a TV S-10 opens first ("Cast" in the menu of a list). */
export async function castFrom(loader: Pick<ListLoader, 'all' | 'get'>, item: MediaItem): Promise<void> {
  const at = loader.get().items.findIndex((i) => i.key === item.key);
  const timer = setTimeout(() => wait(item.key), PATIENCE_MS);
  const { items, total } = await loader.all(Math.max(0, at)).finally(() => {
    clearTimeout(timer);
    if (waitingFor) wait(null);
  });
  // The list may have been replaced while the rest was read.
  const index = items[at]?.key === item.key ? at : items.findIndex((i) => i.key === item.key);
  if (index < 0) castItems([item]);
  else castItems(items, { startIndex: index }, total);
}

/** "Cast all", "Play all" (`shuffle` left out) and "Shuffle" of a whole list. */
export async function castList(loader: Pick<ListLoader, 'all'>, shuffle = false): Promise<void> {
  const { items, total } = await loader.all();
  if (shuffle) castItems(items, { shuffle: true }, total);
  else castMany(items, total);
}

export const playNext = (items: readonly MediaItem[]) => showToast(addedText(cast().playNext(items).fit, 'queue'));
export const addToQueue = (items: readonly MediaItem[]) => showToast(addedText(cast().addToQueue(items).fit, 'queue'));

/** ♡ on one item. */
export function favorite(item: MediaItem): void {
  showToast(t(toggleFavorite(db, item, Date.now()) ? 'toast.favoriteAdded' : 'toast.favoriteRemoved'));
}
/** ♡ on chosen items: those already there stay. */
export function favoriteMany(items: readonly MediaItem[]): void {
  addFavorites(db, items, Date.now());
  showToast(t('toast.favoriteAdded'));
}

/** "Open from Files": one file or many, like a tap in the library. */
export async function openFiles(): Promise<void> {
  // A second tap while the picker is opening: the system refuses it, the first one goes on.
  const picked = await openFromFiles().catch(() => null);
  if (!picked) return;
  const { items, refused } = picked;
  if (refused) showToast(items.length ? t('toast.leftOut', { count: refused }) : t('library:s05.unsupportedTitle'));
  if (!items.length) return;
  if (hasTv()) castMany(items);
  else viewOnPhone(items);
}
