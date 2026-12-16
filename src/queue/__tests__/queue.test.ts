/** Queue rules of product.md §3.2 (codes in the test names). */
import type { MediaItem, MediaKind } from '@/media/types';

import {
  addToQueue, createQueue, currentEntry, EMPTY_QUEUE, goTo, hasNext, moveEntry, nextIndex, nextRepeat, playNext, previousStep, QUEUE_LIMIT,
  removeEntry, restoreEntry, setRepeat, setShuffle, type Queue,
} from '../queue';
import { seeded } from '../testing';

const item = (n: number | string, kind: MediaKind = 'video', more: Partial<MediaItem> = {}): MediaItem => ({ key: `k${n}`, kind, source: 'library', uri: `content://${n}`, name: `${n}`, ...more });
const items = (n: number, kind?: MediaKind) => Array.from({ length: n }, (_, i) => item(i, kind));
const names = (q: Queue) => q.entries.map((e) => e.item.name).join(' ');
const make = (n: number, startIndex = 0, repeat: Queue['repeat'] = 'off') => createQueue(items(n), { startIndex, repeat }, seeded()).queue;

/** What every function must keep: both orders strictly increasing / unique, and equal while Shuffle is off. */
function check(q: Queue) {
  const pos = q.entries.map((e) => e.pos);
  expect(pos.every((p, i) => Number.isInteger(p) && (i === 0 || p > pos[i - 1]!))).toBe(true);
  expect(new Set(q.entries.map((e) => e.original)).size).toBe(pos.length);
  expect(new Set(q.entries.map((e) => e.id)).size).toBe(pos.length);
  expect(q.entries.every((e) => Number.isInteger(e.original))).toBe(true);
  if (!q.shuffle) expect(q.entries.every((e) => e.pos === e.original)).toBe(true);
  expect(q.index).toBeGreaterThanOrEqual(0);
  expect(q.index).toBeLessThan(Math.max(1, pos.length));
  expect(pos.length).toBeLessThanOrEqual(QUEUE_LIMIT);
}

describe('§3.2 size', () => {
  it('§3.2 more than 5,000 → the first 5,000 and `truncated`', () => {
    const { queue, truncated } = createQueue(items(5200), { startIndex: 10 }, seeded());
    expect(truncated).toBe(true);
    expect(queue.entries).toHaveLength(5000);
    expect(queue.entries[4999]!.item.name).toBe('4999');
    expect(currentEntry(queue)!.item.name).toBe('10');
    expect(createQueue(items(5000), {}, seeded()).truncated).toBe(false);
  });

  it('§3.2 an item tapped beyond 5,000 still plays: the 5,000 from there, or the last 5,000', () => {
    const all = items(12_000);
    const a = createQueue(all, { startIndex: 6000 }, seeded()).queue;
    expect([a.entries.length, currentEntry(a)!.item.name, a.index]).toEqual([5000, '6000', 0]);
    const b = createQueue(all, { startIndex: 11_999 }, seeded()).queue;
    expect([b.entries.length, currentEntry(b)!.item.name, b.entries[0]!.item.name]).toEqual([5000, '11999', '7000']);
  });

  it('§3.2 adding to a nearly full queue takes what fits and says how many were left out', () => {
    const q = make(4998);
    const r = addToQueue(q, [item('a'), item('b'), item('c')]);
    expect([r.added, r.dropped, r.queue.entries.length]).toEqual([2, 1, 5000]);
    const full = playNext(r.queue, [item('d')]);
    expect([full.added, full.dropped]).toEqual([0, 1]);
    expect(full.queue).toBe(r.queue);
  });

  it('§3.4 protected tracks never enter the queue; the tapped item is still the current one', () => {
    const list = [item(0, 'audio', { locked: true }), item(1, 'audio'), item(2, 'audio', { locked: true }), item(3, 'audio')];
    const { queue } = createQueue(list, { startIndex: 3 }, seeded());
    expect([names(queue), currentEntry(queue)!.item.name]).toEqual(['1 3', '3']);
    expect(addToQueue(queue, [item('x', 'audio', { locked: true })])).toMatchObject({ added: 0, dropped: 0 });
    expect(createQueue([list[0]!], { startIndex: 0 }, seeded()).queue.entries).toEqual([]);
  });
});

describe('§3.2 Play next / Add to queue', () => {
  it('§3.2 Play next goes right after the current item, Add to queue at the end', () => {
    let q = make(3, 1);
    q = playNext(q, [item('a'), item('b')]).queue;
    q = addToQueue(q, [item('z')]).queue;
    expect(names(q)).toBe('0 1 a b 2 z');
    expect(currentEntry(q)!.item.name).toBe('1');
    q = playNext(q, [item('c')]).queue; // the last asked plays first
    expect(names(q)).toBe('0 1 c a b 2 z');
    check(q);
  });

  it('§3.2 into an empty queue they start one', () => {
    for (const add of [playNext, addToQueue]) {
      const { queue } = add(EMPTY_QUEUE, [item('a'), item('b')]);
      expect([names(queue), queue.index]).toEqual(['a b', 0]);
      check(queue);
    }
  });

  it('§3.2 while shuffled, they also have a place in the original order', () => {
    let q = setShuffle(make(6, 2), true, seeded(7));
    q = playNext(q, [item('a')]).queue;
    q = addToQueue(q, [item('z')]).queue;
    expect(q.entries[1]!.item.name).toBe('a');
    expect(q.entries.at(-1)!.item.name).toBe('z');
    check(q);
    expect(names(setShuffle(q, false, seeded()))).toBe('0 1 2 a 3 4 5 z');
  });

  it('a gap that fills up is spread again: 3,000 items inserted, then 60 one by one', () => {
    let q = playNext(make(4, 1), items(3000)).queue;
    check(q);
    for (let i = 0; i < 60; i++) q = playNext(q, [item(`n${i}`)]).queue;
    check(q);
    expect(q.entries.slice(1, 4).map((e) => e.item.name)).toEqual(['1', 'n59', 'n58']);
    expect(q.entries.at(-1)!.item.name).toBe('3');
    let s = setShuffle(make(4, 1), true, seeded(3));
    s = playNext(s, items(3000)).queue;
    check(s);
    expect(names(setShuffle(s, false, seeded())).startsWith('0 1 0 1 2')).toBe(true);
  });
});

describe('§3.2 order', () => {
  it('§3.2 Shuffle keeps the current item, loses nothing; off → the original order, same item', () => {
    const q = make(50, 20);
    const s = setShuffle(q, true, seeded(5));
    expect([s.index, currentEntry(s)!.item.name]).toEqual([0, '20']);
    expect(names(s)).not.toBe(names(q));
    expect(s.entries.map((e) => e.item.name).sort()).toEqual(q.entries.map((e) => e.item.name).sort());
    check(s);
    const back = setShuffle(goTo(s, 9), false, seeded());
    expect(names(back)).toBe(names(q));
    expect(currentEntry(back)!.id).toBe(s.entries[9]!.id);
    expect(setShuffle(q, false, seeded())).toBe(q);
  });

  it('§3.2 "Shuffle" on an album starts anywhere, not always at its first item', () => {
    const starts = new Set(Array.from({ length: 20 }, (_, i) => currentEntry(createQueue(items(30), { shuffle: true }, seeded(i * 7919 + 1)).queue)!.item.name));
    expect(starts.size).toBeGreaterThan(3);
    expect(currentEntry(createQueue(items(30), { shuffle: true, startIndex: 4 }, seeded()).queue)!.item.name).toBe('4');
  });

  it('S-13 moving an item keeps the current one current, and replaces one entry only', () => {
    const q = make(6, 2);
    const cases: [number, number, string][] = [[0, 5, '1 2 3 4 5 0'], [5, 0, '5 0 1 2 3 4'], [2, 4, '0 1 3 4 2 5'], [4, 2, '0 1 4 2 3 5'], [1, 2, '0 2 1 3 4 5'], [3, 99, '0 1 2 4 5 3']];
    for (const [from, to, want] of cases) {
      const m = moveEntry(q, q.entries[from]!.id, to);
      expect(names(m)).toBe(want);
      expect(currentEntry(m)!.item.name).toBe('2');
      expect(m.entries.filter((e) => !q.entries.includes(e))).toHaveLength(1);
      check(m);
    }
    expect(moveEntry(q, q.entries[3]!.id, 3)).toBe(q);
    expect(moveEntry(q, -1, 3)).toBe(q);
  });

  it('S-13 moved into the same place again and again (numbers run out) stays in order', () => {
    let q = make(5);
    for (let i = 0; i < 40; i++) {
      q = moveEntry(q, q.entries[4]!.id, 1);
      check(q);
    }
    expect(names(q)).toBe('0 1 2 3 4');
  });
});

describe('S-13 Remove and Undo', () => {
  it('before, after and at the current item', () => {
    const q = make(5, 2);
    const at = (n: number) => removeEntry(q, q.entries[n]!.id);
    expect(currentEntry(at(0).queue)!.item.name).toBe('2');
    expect(currentEntry(at(4).queue)!.item.name).toBe('2');
    expect(at(2)).toMatchObject({ wasCurrent: true, ended: false });
    expect(currentEntry(at(2).queue)!.item.name).toBe('3');
  });

  it('the last one while it plays: finished, or the first one with Repeat All', () => {
    const last = (repeat: Queue['repeat']) => {
      const q = make(3, 2, repeat);
      return removeEntry(q, q.entries[2]!.id);
    };
    expect(last('off')).toMatchObject({ wasCurrent: true, ended: true, queue: { index: 1 } });
    expect(last('all')).toMatchObject({ wasCurrent: true, ended: false, queue: { index: 0 } });
    const one = make(1, 0, 'all');
    expect(removeEntry(one, one.entries[0]!.id)).toMatchObject({ ended: true, queue: { index: 0, entries: [] } });
  });

  it('Undo puts it back where it was, also after Shuffle was switched', () => {
    const q = make(5, 2);
    for (let i = 0; i < 5; i++) {
      const r = removeEntry(q, q.entries[i]!.id);
      const back = restoreEntry(r.queue, r.entry!);
      expect(names(back)).toBe(names(q));
      check(back);
    }
    const s = setShuffle(q, true, seeded(11));
    const r = removeEntry(s, s.entries[3]!.id);
    const back = restoreEntry(setShuffle(r.queue, false, seeded()), r.entry!);
    expect(names(back)).toBe(names(q));
    check(back);
    expect(restoreEntry(back, r.entry!)).toBe(back);
  });
});

describe('§3.2 next / previous / repeat', () => {
  it('§3.2 Repeat: Off → All → One → Off', () => {
    expect([nextRepeat('off'), nextRepeat('all'), nextRepeat('one')]).toEqual(['all', 'one', 'off']);
  });

  it('§3.2 at the end: Off = finished, All = first again, One = the same item (Next still moves on)', () => {
    const q = make(3, 2);
    expect(nextIndex(q, 'ended')).toBeNull();
    expect(nextIndex(setRepeat(q, 'all'), 'ended')).toBe(0);
    expect(nextIndex(setRepeat(q, 'one'), 'ended')).toBe(2);
    expect(nextIndex(setRepeat(make(3, 0), 'one'), 'skip')).toBe(1);
    expect([hasNext(q), hasNext(make(3)), hasNext(EMPTY_QUEUE)]).toEqual([false, true, false]);
  });

  it('§3.2 Previous: > 3 s → start of the item; ≤ 3 s → the one before; first item, no repeat → its start', () => {
    const q = make(3, 1);
    expect(previousStep(q, 3001)).toEqual({ restart: true });
    expect(previousStep(q, 3000)).toEqual({ restart: false, index: 0 });
    expect(previousStep(make(3, 0), 500)).toEqual({ restart: true });
    expect(previousStep(make(3, 0, 'all'), 500)).toEqual({ restart: false, index: 2 });
    expect(previousStep(make(1, 0, 'all'), 500)).toEqual({ restart: true });
  });

  it('S-16 Previous on a photo is the photo before, however long it was shown', () => {
    expect(previousStep(createQueue(items(3, 'photo'), { startIndex: 1 }, seeded()).queue, 8000)).toEqual({ restart: false, index: 0 });
  });
});

it('§3.2 2,000 random edits: nothing lost, the current item only changes when it is removed', () => {
  const random = seeded(42);
  const pick = (n: number) => Math.floor(random() * n);
  let q = make(40, 5);
  for (let i = 0; i < 2000; i++) {
    const before = currentEntry(q);
    const n = q.entries.length;
    const e = q.entries[pick(n)]!;
    const op = pick(7);
    let size = n;
    let removedCurrent = false;
    if (op === 0 || op === 1) {
      const r = (op ? addToQueue : playNext)(q, items(1 + pick(3)));
      q = r.queue;
      size = n + r.added;
    } else if (op === 2) q = moveEntry(q, e.id, pick(n));
    else if (op === 3 && n > 5) {
      const r = removeEntry(q, e.id);
      removedCurrent = r.wasCurrent;
      const undo = pick(2) === 1;
      q = undo ? restoreEntry(r.queue, r.entry!) : r.queue;
      size = undo ? n : n - 1;
    } else if (op === 4) q = setShuffle(q, !q.shuffle, random);
    else if (op === 5 && n > 60) {
      for (const x of q.entries.filter((y) => y !== before).slice(0, 30)) q = removeEntry(q, x.id).queue;
      size = n - 30;
    }
    expect(q.entries).toHaveLength(size);
    if (!removedCurrent) expect(currentEntry(q)!.id).toBe(before!.id);
    check(q);
  }
});
