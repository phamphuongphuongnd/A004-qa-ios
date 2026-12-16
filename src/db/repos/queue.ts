/**
 * The queue as it was, kept for the next start of the app (§3.1, §7). `queue_items.position` holds the entry's spaced
 * number (src/queue/queue.ts), not its index: a move or a removal writes one row, whatever the length.
 */
import { currentEntry, EMPTY_QUEUE, newEntryId, type Queue, type QueueEntry } from '@/queue/queue';
import type { MediaItem } from '@/media/types';

import { rawRun, rawValue } from '../raw';
import type { AppDb } from '../types';
import { bulk, inTx } from './common';
import { getSetting, setSettings } from './settings';

export interface SavedQueue {
  queue: Queue;
  /** Where the current item was. */
  positionMs: number;
}

interface StoredRow {
  p: number;
  o: number;
  i: MediaItem;
}

/**
 * One per running app: remembers which entries are in the table and writes the difference. Not a hot path while playing:
 * `savePlace` (one settings row) is the only thing written every 10 s.
 */
export class QueueStore {
  private saved = new Map<number, QueueEntry>();
  private place = '';

  constructor(private readonly db: AppDb) {}

  load(): SavedQueue {
    const json = rawValue<string>(this.db, "select json_group_array(json_object('p', position, 'o', original, 'i', json(item)) order by position) from queue_items");
    const rows = JSON.parse(json ?? '[]') as StoredRow[];
    const s = getSetting(this.db, 'queue');
    const entries = rows.map((r): QueueEntry => ({ id: newEntryId(), item: r.i, pos: r.p, original: r.o }));
    this.saved = new Map(entries.map((e) => [e.id, e]));
    if (!entries.length) return { queue: { ...EMPTY_QUEUE, repeat: s.repeat, shuffle: s.shuffle }, positionMs: 0 };
    const index = Number.isInteger(s.index) && s.index >= 0 && s.index < entries.length ? s.index : 0;
    return { queue: { entries, index, repeat: s.repeat, shuffle: s.shuffle }, positionMs: index === s.index ? Math.max(0, s.positionMs) : 0 };
  }

  /** Items, order, current place. Returns the number of rows written (tests). */
  save(queue: Queue, positionMs: number): number {
    const gone = new Map(this.saved);
    const fresh: QueueEntry[] = [];
    for (const e of queue.entries) {
      if (gone.get(e.id) === e) gone.delete(e.id);
      else fresh.push(e);
    }
    const rows = gone.size + fresh.length;
    if (rows) {
      bulk(rows, ['queue_items', 'settings'], () =>
        inTx(this.db, (tx) => {
          if (gone.size === this.saved.size) rawRun(tx, 'delete from queue_items');
          else if (gone.size) rawRun(tx, 'delete from queue_items where position in (select value from json_each(?))', [JSON.stringify([...gone.values()].map((e) => e.pos))]);
          if (fresh.length) {
            rawRun(
              tx,
              "insert into queue_items (position, original, item) select json_extract(value, '$.p'), json_extract(value, '$.o'), json_extract(value, '$.i') from json_each(?)",
              [JSON.stringify(fresh.map((e): StoredRow => ({ p: e.pos, o: e.original, i: e.item })))],
            );
          }
          this.writePlace(tx, queue, positionMs);
        }),
      );
      for (const id of gone.keys()) this.saved.delete(id);
      for (const e of fresh) this.saved.set(e.id, e);
    } else this.writePlace(this.db, queue, positionMs);
    return rows;
  }

  /** Only where it is (item, position, repeat, shuffle): every 10 s while playing. */
  savePlace(queue: Queue, positionMs: number): void {
    this.writePlace(this.db, queue, positionMs);
  }

  private writePlace(db: AppDb, queue: Queue, positionMs: number): void {
    const value = { index: queue.index, positionMs: currentEntry(queue) ? Math.max(0, Math.round(positionMs)) : 0, repeat: queue.repeat, shuffle: queue.shuffle };
    const text = JSON.stringify(value);
    if (text === this.place) return;
    setSettings(db, { queue: value });
    this.place = text;
  }
}
