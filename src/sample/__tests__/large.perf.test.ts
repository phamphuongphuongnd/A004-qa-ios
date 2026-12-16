/**
 * Lists at their limit (5,000 items), timed on this PC; a budget that breaks fails the test. The Galaxy A13 release build
 * is 6–10 times slower (A010, qa/perf): budgets keep every step under ~0.5 s there. Table: `PERF_OUT=<file>.md npx jest src/sample`.
 */
import { writeFileSync } from 'fs';

import { createPlaylist, listPlaylistItems, listPlaylists, movePlaylistItem } from '@/db/repos/playlists';
import { QueueStore } from '@/db/repos/queue';
import { makeTestDb } from '@/db/testing/testDb';
import { addToQueue, createQueue, moveEntry, playNext, removeEntry, setShuffle } from '@/queue/queue';
import { seeded } from '@/queue/testing';
import { World } from '@/state/testing/fakes';

import { loadLargeData, SAMPLE_NOW, samplePhotos } from '..';

const rows: string[] = [];
const over: string[] = [];
/** Best of 7 runs: a busy PC slows some of them, slower code slows all. `setUp` is not timed. */
function time<T>(name: string, budgetMs: number, run: (x: T) => unknown, setUp: () => T = () => undefined as T) {
  const took = Array.from({ length: 7 }, () => {
    const x = setUp();
    const t = performance.now();
    run(x);
    return performance.now() - t;
  }).sort((a, b) => a - b)[0]!;
  rows.push(`| ${name} | ${took.toFixed(1)} | ${budgetMs} |`);
  if (took > budgetMs) over.push(`${name}: ${took.toFixed(1)} ms > ${budgetMs} ms`);
}

it('5,000 items: queue, saved queue and playlist stay within budget', () => {
  const db = makeTestDb();
  loadLargeData(db, SAMPLE_NOW);
  const photos = samplePhotos('Camera', 5000);
  const random = seeded(9);
  const q = createQueue(photos, { startIndex: 2500 }, random).queue;
  const shuffled = setShuffle(q, true, random);
  const more = photos.slice(0, 10);
  const short = createQueue(photos.slice(0, 4900), { startIndex: 10 }, random).queue;

  time('Cast all: danh sách → hàng chờ', 30, () => createQueue(photos, { startIndex: 0 }, random));
  time('Bật Shuffle', 40, () => setShuffle(q, true, random));
  time('Tắt Shuffle (về thứ tự gốc)', 40, () => setShuffle(shuffled, false, random));
  time('Đổi chỗ một mục', 10, () => moveEntry(q, q.entries[4800]!.id, 3));
  time('Xoá một mục', 10, () => removeEntry(q, q.entries[100]!.id));
  time('Play next 10 mục', 10, () => playNext(short, more));
  time('Add to queue 10 mục (đang Shuffle)', 20, () => addToQueue(setShuffle(short, true, random), more));

  const store = () => {
    const s = new QueueStore(db);
    return { s, queue: s.load().queue };
  };
  time('Nạp hàng chờ khi mở app', 60, () => new QueueStore(db).load());
  time('Lưu sau khi đổi chỗ một mục', 20, ({ s, queue }) => s.save(moveEntry(queue, queue.entries[4000]!.id, 5), 0), store);
  time('Lưu sau khi Shuffle (ghi lại cả 5.000)', 120, ({ s, queue }) => s.save(setShuffle(queue, !queue.shuffle, random), 0), store);

  const id = listPlaylists(db)[0]!.id;
  const entries = listPlaylistItems(db, id);
  let n = 0;
  time('Mở playlist 5.000 mục', 60, () => listPlaylistItems(db, id));
  time('Danh sách playlist (S-20)', 10, () => listPlaylists(db));
  time('Đổi chỗ một mục trong playlist', 10, () => movePlaylistItem(db, id, entries[4900 + n]!.id, 10 + n++ * 400, SAMPLE_NOW));
  time('Save as playlist 5.000 mục', 150, () => createPlaylist(db, `Copy ${n++}`, photos, SAMPLE_NOW));

  const w = new World(db);
  w.c.restore();
  expect(w.s.queue.entries).toHaveLength(5000);
  time('Bấm Next ×10 trên hàng chờ 5.000', 10, () => {
    for (let i = 0; i < 10; i++) w.c.next();
  });

  const table = ['| Việc (5.000 mục) | ms trên PC (nhanh nhất trong 7 lần) | Ngân sách |', '|---|---|---|', ...rows].join('\n');
  if (process.env.PERF_OUT) writeFileSync(process.env.PERF_OUT, `${table}\n`);
  expect(over).toEqual([]);
});
