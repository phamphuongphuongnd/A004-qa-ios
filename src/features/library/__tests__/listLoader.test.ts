/** Lists of up to 12,000 items, in pages, with a library that changes meanwhile. */
import type { MediaItem, MediaKind } from '@/media/types';
import type { LibraryList, LibraryPage } from '@/sources/library';

import { albumLists, ListLoader } from '../listLoader';

jest.mock('@/sources/library', () => ({ MAX_QUEUE: 5000, PAGE: 60, libraryPage: jest.fn() }));

const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 16);
const make = (kind: MediaKind, n: number, step = DAY, from = START): MediaItem[] =>
  Array.from({ length: n }, (_, i) => ({ key: `${kind}${i}`, kind, source: 'library', uri: `content://${kind}/${i}`, name: `${kind} ${i}`, modifiedAt: from - i * step }));

function phone(all: Partial<Record<MediaKind, MediaItem[]>>) {
  const p = {
    all,
    reads: [] as [string, number, number][],
    broken: false,
    page: async (list: LibraryList, offset: number, limit: number): Promise<LibraryPage> => {
      p.reads.push([list.kind, offset, limit]);
      await Promise.resolve();
      if (p.broken) throw new Error('library');
      const rows = p.all[list.kind] ?? [];
      const items = rows.slice(offset, offset + limit);
      const next = offset + items.length;
      return { total: rows.length, durationMs: offset ? undefined : 1000, items, nextOffset: items.length && next < rows.length ? next : undefined };
    },
  };
  return p;
}
const photos: LibraryList[] = [{ kind: 'photo' }];
const start = (p: ReturnType<typeof phone>, lists = photos, pause = () => Promise.resolve()) => new ListLoader(lists, { page: p.page, pause });
const keys = (l: ListLoader) => l.get().items.map((i) => i.key);

it('shows the first page at once, then reads the rest by itself', async () => {
  const p = phone({ photo: make('photo', 5000) });
  const l = start(p);
  expect(l.get()).toMatchObject({ status: 'loading', complete: false });
  await l.load();
  expect(l.get()).toMatchObject({ status: 'ready', total: 5000, complete: false, counts: { photo: 5000 }, durationMs: 1000 });
  expect(l.get().items).toHaveLength(60);
  const { items } = await l.all();
  expect(items).toHaveLength(5000);
  expect(new Set(items.map((i) => i.key)).size).toBe(5000);
  expect(p.reads.length).toBe(11);
});

it('reading ahead does not draw: the grid grows only when its end comes near (P-01…P-03)', async () => {
  const p = phone({ photo: make('photo', 5000) });
  const l = start(p);
  let draws = 0;
  l.subscribe(() => draws++);
  await l.load();
  await new Promise((r) => setTimeout(r, 20));
  expect(p.reads.length).toBe(11);
  expect(draws).toBe(1);
  expect(l.get().items).toHaveLength(60);
  p.reads = [];
  for (let n = 0; n < 10; n++) expect(await l.more()).toBe(true);
  expect(p.reads).toEqual([]);
  expect(draws).toBe(11);
  expect(keys(l)).toEqual(p.all.photo!.map((i) => i.key));
  expect(l.get()).toMatchObject({ complete: true, durationMs: 1000 });
  expect(await l.more()).toBe(false);
});

it('a list of nothing, and one shorter than a page', async () => {
  const l = start(phone({}));
  await l.load();
  expect(l.get()).toMatchObject({ status: 'ready', total: 0, complete: true, items: [] });
  const few = start(phone({ photo: make('photo', 7) }));
  await few.load();
  expect([few.get().items.length, few.get().complete]).toEqual([7, true]);
});

describe('more than a queue can hold', () => {
  it('stops at 5,000 until somebody scrolls there', async () => {
    const p = phone({ photo: make('photo', 12_000) });
    const l = start(p);
    await l.load();
    const read = (await l.all()).items.length;
    expect(read).toBeGreaterThanOrEqual(5000);
    expect(read).toBeLessThan(5500);
    await new Promise((r) => setTimeout(r, 20));
    expect((await l.all()).items).toHaveLength(read);
    while (l.get().items.length < read) await l.more();
    expect(l.get().items).toHaveLength(read);
    expect(await l.more()).toBe(true);
    expect(l.get().items.length).toBe(read + 500);
  });
  it('an item far down brings the 5,000 from there on (§3.2)', async () => {
    const l = start(phone({ photo: make('photo', 12_000) }));
    await l.load();
    const { items, total } = await l.all(6000);
    expect(items.length).toBeGreaterThanOrEqual(11_000);
    expect(total).toBe(12_000);
  });
});

describe('back on the screen', () => {
  it('nothing changed: one short look, the same list object', async () => {
    const p = phone({ photo: make('photo', 2000) });
    const l = start(p);
    await l.load();
    await l.all();
    const { items } = l.get();
    p.reads = [];
    await l.load();
    expect(l.get().items).toBe(items);
    expect(p.reads).toEqual([['photo', 0, 60]]);
  });
  it('a new photo: replaced in one step, never shorter in between', async () => {
    const p = phone({ photo: make('photo', 2000) });
    const l = start(p);
    await l.load();
    await l.all();
    const lengths: number[] = [];
    l.subscribe(() => lengths.push(l.get().items.length));
    p.all.photo = [{ ...p.all.photo![0]!, key: 'new', modifiedAt: START + DAY }, ...p.all.photo!];
    await l.load();
    const { items } = await l.all();
    expect(keys(l)[0]).toBe('new');
    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(60);
    expect(items).toHaveLength(2001);
  });
  it('left in the middle of reading: goes on later, nothing missing, nothing twice', async () => {
    const p = phone({ photo: make('photo', 3000) });
    let go = () => {};
    const l = start(p, photos, () => new Promise((r) => (go = r)));
    await l.load();
    go();
    l.stop(); // while a read is on its way
    await new Promise((r) => setTimeout(r, 5));
    expect(l.get().items.length).toBeLessThan(3000);
    await l.load();
    const { items } = await l.all();
    expect(items.map((i) => i.key)).toEqual(p.all.photo!.map((i) => i.key));
  });
  it('photos deleted until none is left', async () => {
    const p = phone({ photo: make('photo', 100) });
    const l = start(p);
    await l.load();
    p.all.photo = [];
    await l.load();
    expect(l.get()).toMatchObject({ status: 'ready', total: 0, items: [], complete: true });
  });
});

it('a photo taken while the list is read does not come twice', async () => {
  const p = phone({ photo: make('photo', 1000) });
  const l = start(p);
  await l.load();
  p.all.photo = [{ ...p.all.photo![0]!, key: 'new' }, ...p.all.photo!];
  const { items } = await l.all();
  expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
});

it('no answer: failed; "Try again" works; a list on screen stays when a later look fails', async () => {
  const p = phone({ photo: make('photo', 100) });
  p.broken = true;
  const l = start(p);
  await l.load();
  expect(l.get().status).toBe('failed');
  p.broken = false;
  await l.load();
  while (await l.more());
  expect(l.get()).toMatchObject({ status: 'ready', complete: true });
  p.broken = true;
  await l.load();
  expect(l.get().status).toBe('ready');
  expect(l.get().items).toHaveLength(100);
});

describe('an album with photos and videos (S-03)', () => {
  it('one list by date, and how many of each', async () => {
    const p = phone({ photo: make('photo', 120, DAY), video: make('video', 28, 4 * DAY, START - 1) });
    const l = start(p, albumLists('7'));
    await l.load();
    expect(l.get()).toMatchObject({ total: 148, counts: { photo: 120, video: 28 } });
    const { items } = await l.all();
    expect(items).toHaveLength(148);
    const dates = items.map((i) => i.modifiedAt!);
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    expect(items.slice(0, 3).map((i) => i.key)).toEqual(['photo0', 'video0', 'photo1']);
  });
  it('all videos older than 5,000 photos', async () => {
    const p = phone({ photo: make('photo', 2000, 1000), video: make('video', 700, 1000, START - 400 * DAY) });
    const l = start(p, albumLists('7'));
    await l.load();
    const { items } = await l.all();
    expect(items).toHaveLength(2700);
    expect(items[1999]!.kind).toBe('photo');
    expect(items[2000]!.key).toBe('video0');
  });
});
