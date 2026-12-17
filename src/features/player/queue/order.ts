/** S-13 shows what comes after the current item, not the whole queue. Pure: from a place in that list to a place in the queue. */
import { indexOfEntry, type Queue, type QueueEntry } from '@/queue/queue';

/** In the order they will play. With Repeat All the ones before the current item come round again. */
export function upcoming(q: Pick<Queue, 'entries' | 'index' | 'repeat'>): readonly QueueEntry[] {
  const after = q.entries.slice(q.index + 1);
  return q.repeat === 'all' && q.index > 0 ? [...after, ...q.entries.slice(0, q.index)] : after;
}

/** The index to give to `moveInQueue` so that the entry stands at `to` in the list above. */
export function placeInQueue(q: Queue, id: number, to: number): number {
  const from = indexOfEntry(q, id);
  const current = from < q.index ? q.index - 1 : q.index;
  // Without the entry itself: that many come after the current item.
  const after = q.entries.length - 1 - (current + 1);
  return to <= after ? current + 1 + to : to - after;
}

/** Where the row lands when its upper edge is `top` points below the first row. */
export const slotAt = (top: number, rowHeight: number, count: number) => Math.max(0, Math.min(count - 1, Math.round(top / rowHeight)));

/** How far a row moves aside while another one is carried from `from` to `to`. */
export const aside = (index: number, from: number, to: number): -1 | 0 | 1 => (index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0);
