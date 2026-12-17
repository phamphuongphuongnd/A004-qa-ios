/** What S-20 and S-21 do with their lists. The whole list is in memory here, unlike the library's. */
import { castItems } from '@/features/library/actions';
import type { ListLoader } from '@/features/library/listLoader';
import { viewOnPhone } from '@/features/library/viewing';
import type { RecentRow } from '@/db';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { cast } from '@/state';
import { dayBucket, formatDate } from '@/ui/format';

import type { LostItems } from './useLost';

/** For the parts of src/features/library that take a loader: they only ask it for its items. */
export function listOf(items: readonly MediaItem[]): ListLoader {
  const all = { items, total: items.length };
  return { get: () => all, all: async () => all, more: async () => undefined } as unknown as ListLoader;
}

/** Without the lost ones; when all are lost, all: the player then says what is wrong with them. */
export function playable(items: readonly MediaItem[], lost: LostItems): readonly MediaItem[] {
  if (!lost.size) return items;
  const there = items.filter((i) => !lost.has(i.key));
  return there.length ? there : items;
}

/** The list from this place on. Lost items before and after it are left out. */
function from(items: readonly MediaItem[], at: number, lost: LostItems): [MediaItem[], number] {
  const list = items.flatMap((item, i) => (i === at || !lost.has(item.key) ? [{ item, i }] : []));
  return [list.map((x) => x.item), list.findIndex((x) => x.i === at)];
}
export function castAt(items: readonly MediaItem[], at: number, lost: LostItems): void {
  const [list, startIndex] = from(items, at, lost);
  castItems(list, { startIndex });
}
/** A tap: plays it with the list behind it; without a TV it is shown on the phone (S-19). By place: a playlist may hold a file twice. */
export function openAt(items: readonly MediaItem[], at: number, lost: LostItems): void {
  if (['connected', 'reconnecting'].includes(cast().getSnapshot().phase)) castAt(items, at, lost);
  else viewOnPhone(...from(items, at, lost));
}

// ---------------------------------------------------------------- Recent

export type RecentLine = { type: 'day'; key: string; title: string } | { type: 'item'; key: string; item: MediaItem; at: number; sub: string };

const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
/** `9:41 PM`. Newer engines put a narrow space before PM that the app's font does not have. */
export const formatTime = (epochMs: number) => time.format(epochMs).replace(/\s/g, ' ');

/** "Today", "Yesterday", "Dec 12, 2026", with "Living Room TV · 9:41 PM" under each name. */
export function recentLines(rows: readonly RecentRow[], now: number): RecentLine[] {
  const lines: RecentLine[] = [];
  let day = '';
  rows.forEach((r, at) => {
    const bucket = dayBucket(r.playedAt, now);
    const title = bucket ? t(`saved:recent.${bucket}`) : formatDate(r.playedAt);
    if (title !== day) lines.push({ type: 'day', key: `day:${title}`, title });
    day = title;
    lines.push({ type: 'item', key: r.itemKey, item: r.item, at, sub: [r.deviceName, formatTime(r.playedAt)].filter(Boolean).join(' · ') });
  });
  return lines;
}
