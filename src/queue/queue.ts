/**
 * The Queue (CONTEXT.md, product.md §3.2) as plain data and pure functions: up to 5,000 items, one current position.
 * Every function returns a new queue; entries that did not move keep their object, so saving writes only what changed.
 *
 * `pos` orders the queue as played, `original` as it was before Shuffle. They are spaced 1,024 apart: moving or inserting
 * takes a number in the gap and renumbers everything only when a gap is full. While Shuffle is off, `pos === original`.
 */
import type { MediaItem } from '@/media/types';

export const QUEUE_LIMIT = 5000;
/** Previous: past this, go back to the start of the item (§3.2). */
export const PREVIOUS_RESTART_MS = 3000;
const STEP = 1024;

export type Repeat = 'off' | 'all' | 'one';

export interface QueueEntry {
  /** Unique in this run of the app: the same file may be queued twice. */
  readonly id: number;
  readonly item: MediaItem;
  readonly pos: number;
  readonly original: number;
}
export interface Queue {
  readonly entries: readonly QueueEntry[];
  /** Index of the current entry; 0 when empty. */
  readonly index: number;
  readonly repeat: Repeat;
  readonly shuffle: boolean;
}
/** 0 ≤ x < 1, like Math.random. */
export type Random = () => number;

export const EMPTY_QUEUE: Queue = { entries: [], index: 0, repeat: 'off', shuffle: false };

let lastId = 0;
export const newEntryId = () => ++lastId;

export const currentEntry = (q: Queue): QueueEntry | null => q.entries[q.index] ?? null;
export const indexOfEntry = (q: Queue, id: number) => q.entries.findIndex((e) => e.id === id);

function shuffled<T>(list: readonly T[], random: Random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const withPos = (e: QueueEntry, pos: number, original = e.original): QueueEntry => (e.pos === pos && e.original === original ? e : { ...e, pos, original });

/** Spreads the numbers again, keeping both orders. */
function renumber(entries: readonly QueueEntry[]): QueueEntry[] {
  const rank = new Map([...entries].sort((a, b) => a.original - b.original).map((e, i) => [e.id, (i + 1) * STEP]));
  return entries.map((e, i) => withPos(e, (i + 1) * STEP, rank.get(e.id)!));
}

/** `count` whole numbers strictly between two neighbours (undefined = open end), or null when the gap is full. */
function numbersBetween(before: number | undefined, after: number | undefined, count: number): number[] | null {
  const lo = before ?? (after === undefined ? 0 : after - STEP * (count + 1));
  const hi = after ?? lo + STEP * (count + 1);
  const gap = (hi - lo) / (count + 1);
  if (gap < 1) return null;
  return Array.from({ length: count }, (_, i) => lo + Math.floor(gap * (i + 1)));
}

// ---------------------------------------------------------------- building

export interface NewQueueOptions {
  /** Item tapped. Left out + shuffle = start anywhere. */
  startIndex?: number;
  repeat?: Repeat;
  shuffle?: boolean;
}
export interface NewQueue {
  queue: Queue;
  /** More than 5,000: "Only the first 5,000 items were added." */
  truncated: boolean;
}

/**
 * The list being viewed becomes the queue, starting at the tapped item. Over 5,000: the first 5,000 — or, when the tapped
 * item is further down, the 5,000 that start there (it must play). Protected tracks are left out.
 */
export function createQueue(items: readonly MediaItem[], options: NewQueueOptions, random: Random): NewQueue {
  const tapped = options.startIndex === undefined ? undefined : items[options.startIndex];
  const list = items.some((i) => i.locked) ? items.filter((i) => !i.locked) : items;
  let start = tapped && !tapped.locked ? (list === items ? options.startIndex! : list.indexOf(tapped)) : 0;
  const from = start < QUEUE_LIMIT ? 0 : Math.min(start, list.length - QUEUE_LIMIT);
  const kept = list.length > QUEUE_LIMIT ? list.slice(from, from + QUEUE_LIMIT) : list;
  start -= from;
  const entries = kept.map((item, i): QueueEntry => ({ id: newEntryId(), item, pos: (i + 1) * STEP, original: (i + 1) * STEP }));
  let queue: Queue = { entries, index: entries.length ? start : 0, repeat: options.repeat ?? 'off', shuffle: false };
  if (options.shuffle) {
    if (!tapped && entries.length) queue = { ...queue, index: Math.floor(random() * entries.length) };
    queue = setShuffle(queue, true, random);
  }
  return { queue, truncated: list.length > QUEUE_LIMIT };
}

// ---------------------------------------------------------------- editing

/**
 * How an "Add" went, one toast each (product.md §5.0): `all` "Added to queue" · `part` "Only the first 5,000 items were
 * added." · `full` nothing fitted: "The queue is full (5,000 items)." · `locked` "None of these tracks can be cast."
 */
export type Fit = 'all' | 'part' | 'full' | 'locked';
export const fitOf = (added: number, dropped: number): Fit => (!dropped ? 'all' : added ? 'part' : 'full');

export interface Added {
  queue: Queue;
  added: number;
  /** Did not fit in 5,000. */
  dropped: number;
  fit: Fit;
}

function insertAt(q: Queue, items: readonly MediaItem[], at: number, end: boolean): Added {
  const open = items.filter((i) => !i.locked);
  const add = open.slice(0, Math.max(0, QUEUE_LIMIT - q.entries.length));
  const dropped = open.length - add.length;
  const result = { added: add.length, dropped, fit: items.length && !open.length ? ('locked' as const) : fitOf(add.length, dropped) };
  if (!add.length) return { queue: q, ...result };
  let entries = q.entries;
  const numbers = () => {
    const pos = numbersBetween(entries[at - 1]?.pos, entries[at]?.pos, add.length);
    if (!q.shuffle || !pos) return pos && { pos, original: pos };
    // The original order takes them at the same place: after the current item, or at its own end.
    const sorted = entries.map((e) => e.original).sort((a, b) => a - b);
    const prev = end ? sorted[sorted.length - 1] : entries[at - 1]?.original;
    const original = numbersBetween(prev, end ? undefined : sorted.find((n) => n > (prev ?? -Infinity)), add.length);
    return original && { pos, original };
  };
  let n = numbers();
  if (!n) {
    entries = renumber(entries);
    n = numbers();
    // A thousand items or more into one gap: give them their own numbers by rebuilding both orders.
    if (!n) return { queue: rebuildWith(q, entries, add, at), ...result };
  }
  const fresh = add.map((item, i): QueueEntry => ({ id: newEntryId(), item, pos: n.pos[i]!, original: n.original[i]! }));
  return { queue: { ...q, entries: [...entries.slice(0, at), ...fresh, ...entries.slice(at)] }, ...result };
}

function rebuildWith(q: Queue, entries: readonly QueueEntry[], add: readonly MediaItem[], at: number): Queue {
  // Fractions keep the place in the original order until `renumber` turns them into whole numbers.
  const prev = entries[at - 1]?.original ?? 0;
  const fresh = add.map((item, i): QueueEntry => ({ id: newEntryId(), item, pos: 0, original: prev + (i + 1) / (add.length + 1) }));
  return { ...q, entries: renumber([...entries.slice(0, at), ...fresh, ...entries.slice(at)]) };
}

/** "Play next": right after the current item. */
export const playNext = (q: Queue, items: readonly MediaItem[]): Added => insertAt(q, items, Math.min(q.index + 1, q.entries.length), false);
/** "Add to queue": at the end. */
export const addToQueue = (q: Queue, items: readonly MediaItem[]): Added => insertAt(q, items, q.entries.length, true);

export interface Removed {
  queue: Queue;
  entry: QueueEntry | null;
  at: number;
  /** The current item was removed: the one now at `queue.index` plays, or nothing when `ended`. */
  wasCurrent: boolean;
  /** It was the last one: with Repeat All the first plays next, else the queue is finished. */
  ended: boolean;
}

export function removeEntry(q: Queue, id: number): Removed {
  const at = indexOfEntry(q, id);
  if (at < 0) return { queue: q, entry: null, at, wasCurrent: false, ended: false };
  const entries = q.entries.filter((_, i) => i !== at);
  const wasCurrent = at === q.index;
  const ended = wasCurrent && at === entries.length && (q.repeat !== 'all' || !entries.length);
  const index = at < q.index ? q.index - 1 : wasCurrent && at === entries.length ? (q.repeat === 'all' ? 0 : Math.max(0, at - 1)) : q.index;
  return { queue: { ...q, entries, index }, entry: q.entries[at]!, at, wasCurrent, ended };
}

/** "Undo" after Remove. The current item stays the current one. */
export function restoreEntry(q: Queue, removed: QueueEntry): Queue {
  if (q.entries.length >= QUEUE_LIMIT || indexOfEntry(q, removed.id) >= 0) return q;
  // Shuffle may have been switched off meanwhile: then its place is the one in the original order.
  const entry = q.shuffle ? removed : withPos(removed, removed.original);
  const found = q.entries.findIndex((e) => e.pos >= entry.pos);
  const at = found < 0 ? q.entries.length : found;
  const entries = [...q.entries.slice(0, at), entry, ...q.entries.slice(at)];
  const index = q.entries.length && at <= q.index ? q.index + 1 : q.index;
  // Its number was given to another entry meanwhile.
  const clash = q.entries[at]?.pos === entry.pos || q.entries.some((e) => e.original === entry.original);
  if (!clash) return { ...q, entries, index };
  return { ...q, index, entries: q.shuffle ? renumber(entries) : renumber(entries.map((e, i) => withPos(e, i, i))) };
}

/** Drag, "Move up", "Move down". `to` = index in the new order. */
export function moveEntry(q: Queue, id: number, to: number): Queue {
  const from = indexOfEntry(q, id);
  const target = Math.max(0, Math.min(q.entries.length - 1, Math.trunc(to)));
  if (from < 0 || from === target) return q;
  const others = q.entries.filter((_, i) => i !== from);
  const currentLeft = from < q.index ? q.index - 1 : q.index;
  const index = from === q.index ? target : target <= currentLeft ? currentLeft + 1 : currentLeft;
  const n = numbersBetween(others[target - 1]?.pos, others[target]?.pos, 1);
  const moved = q.entries[from]!;
  const put = (e: QueueEntry) => [...others.slice(0, target), e, ...others.slice(target)];
  if (n) return { ...q, index, entries: put(withPos(moved, n[0]!, q.shuffle ? moved.original : n[0])) };
  const list = put(moved);
  return { ...q, index, entries: q.shuffle ? renumber(list) : renumber(list.map((e, i) => withPos(e, i, i))) };
}

// ---------------------------------------------------------------- order

export const setRepeat = (q: Queue, repeat: Repeat): Queue => (q.repeat === repeat ? q : { ...q, repeat });
/** Off → All → One → Off. */
export const nextRepeat = (r: Repeat): Repeat => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off');

/**
 * On: the current item goes first and everything else follows in random order, so nothing is skipped with Repeat Off.
 * Off: back to the original order, still on the current item.
 */
export function setShuffle(q: Queue, on: boolean, random: Random): Queue {
  if (q.shuffle === on) return q;
  const current = currentEntry(q);
  if (!current) return { ...q, shuffle: on };
  if (on) {
    const rest = shuffled(q.entries.filter((e) => e !== current), random);
    return { ...q, shuffle: true, index: 0, entries: [current, ...rest].map((e, i) => withPos(e, (i + 1) * STEP)) };
  }
  const entries = [...q.entries].sort((a, b) => a.original - b.original).map((e) => withPos(e, e.original));
  return { ...q, shuffle: false, entries, index: entries.findIndex((e) => e.id === current.id) };
}

// ---------------------------------------------------------------- moving through it

/**
 * The index to play next, or null = queue finished. `ended` = the item played to its end (Repeat One replays it);
 * `skip` = Next, or an item that could not play (Repeat One moves on).
 */
export function nextIndex(q: Queue, why: 'ended' | 'skip'): number | null {
  if (!q.entries.length) return null;
  if (why === 'ended' && q.repeat === 'one') return q.index;
  if (q.index + 1 < q.entries.length) return q.index + 1;
  return q.repeat === 'all' ? 0 : null;
}

/** Previous: > 3 s into a video or track → its start; else the item before; first item → its start (or the last, Repeat All). */
export function previousStep(q: Queue, positionMs: number): { restart: true } | { restart: false; index: number } {
  const photo = currentEntry(q)?.item.kind === 'photo';
  if (!photo && positionMs > PREVIOUS_RESTART_MS) return { restart: true };
  if (q.index > 0) return { restart: false, index: q.index - 1 };
  return q.repeat === 'all' && q.entries.length > 1 ? { restart: false, index: q.entries.length - 1 } : { restart: true };
}

export const hasNext = (q: Queue) => nextIndex(q, 'skip') !== null;

export const goTo = (q: Queue, index: number): Queue => (index === q.index || !q.entries[index] ? q : { ...q, index });
