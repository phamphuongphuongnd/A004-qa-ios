/**
 * One list of the library for a screen: shows the first page at once, then reads on by itself in the background, so that
 * a tap on any picture can make the whole list the queue (product.md §3.1) without waiting. Knows nothing of React.
 *
 * Several lists (photos + videos of one album, S-03) become one, by date.
 */
import type { MediaItem, MediaKind } from '@/media/types';
import { libraryPage, MAX_QUEUE, PAGE, type LibraryList, type LibraryPage } from '@/sources/library';

/** After the first page. 5,000 photos: 10 more. */
export const CHUNK = 500;

export interface ListState {
  /** `loading` = nothing to show yet (grey grid) · `failed` = the phone's library did not answer. */
  status: 'loading' | 'ready' | 'failed';
  items: readonly MediaItem[];
  /** Of the whole list, also what is not read yet. */
  total: number;
  counts: Partial<Record<MediaKind, number>>;
  /** Of the whole list; undefined = not known (yet). Music only. */
  durationMs: number | undefined;
  /** Every item is in `items`. */
  complete: boolean;
}

const EMPTY: ListState = { status: 'loading', items: [], total: 0, counts: {}, durationMs: undefined, complete: false };

type Page = (list: LibraryList, offset: number, limit: number) => Promise<LibraryPage>;

/** Reads one or more lists as one. */
class Reader {
  private readonly parts: { list: LibraryList; waiting: MediaItem[]; offset: number | undefined; total: number; durationMs: number | undefined }[];
  private readonly seen = new Set<string>();
  constructor(
    lists: readonly LibraryList[],
    private readonly page: Page,
  ) {
    this.parts = lists.map((list) => ({ list, waiting: [], offset: 0, total: 0, durationMs: undefined }));
  }

  /** At least `limit` more items unless the lists end. */
  async next(limit: number): Promise<MediaItem[]> {
    // Each list must be read far enough for the next `limit` items, whichever list they come from.
    await Promise.all(
      this.parts.map(async (p) => {
        while (p.offset !== undefined && p.waiting.length < limit) {
          const page: LibraryPage = await this.page(p.list, p.offset, limit - p.waiting.length);
          p.waiting.push(...page.items);
          p.offset = page.nextOffset;
          p.total = page.total;
          p.durationMs ??= page.durationMs;
        }
      }),
    );
    const merged = this.parts.length === 1 ? this.parts[0]!.waiting.splice(0) : this.merge(limit);
    // A file that came or went while reading moves the rest by one: the same item can come twice.
    return merged.filter((i) => !this.seen.has(i.key) && this.seen.add(i.key));
  }

  private merge(limit: number): MediaItem[] {
    const oldest = this.parts[0]!.list.sort === 'oldest';
    const at = this.parts.map(() => 0);
    const out: MediaItem[] = [];
    while (out.length < limit) {
      let best = -1;
      for (let n = 0; n < this.parts.length; n++) {
        const item = this.parts[n]!.waiting[at[n]!];
        if (!item) continue;
        const than = best < 0 ? undefined : this.parts[best]!.waiting[at[best]!];
        const order = than ? (item.modifiedAt ?? 0) - (than.modifiedAt ?? 0) : 0;
        if (!than || (oldest ? order < 0 : order > 0)) best = n;
      }
      if (best < 0) break;
      out.push(this.parts[best]!.waiting[at[best]!++]!);
    }
    this.parts.forEach((p, n) => p.waiting.splice(0, at[n]));
    return out;
  }

  get done() {
    return this.parts.every((p) => p.offset === undefined && !p.waiting.length);
  }
  get facts(): Pick<ListState, 'total' | 'counts' | 'durationMs'> {
    const counts: ListState['counts'] = {};
    for (const p of this.parts) counts[p.list.kind] = (counts[p.list.kind] ?? 0) + p.total;
    return { total: this.parts.reduce((n, p) => n + p.total, 0), counts, durationMs: this.parts.length === 1 ? this.parts[0]!.durationMs : undefined };
  }
}

export interface ListDeps {
  page?: Page;
  /** Lets the app draw and answer taps between two reads. */
  pause?: () => Promise<void>;
}

export class ListLoader {
  private state = EMPTY;
  private readonly listeners = new Set<() => void>();
  private reader: Reader;
  /** Counts up with every `load` and `stop`: an answer for an older one is dropped. */
  private run = 0;
  private opening: Promise<void> | null = null;
  private appending: Promise<void> | null = null;
  private readonly page: Page;
  private readonly pause: () => Promise<void>;

  constructor(
    readonly lists: readonly LibraryList[],
    deps: ListDeps = {},
  ) {
    this.page = deps.page ?? libraryPage;
    this.pause = deps.pause ?? (() => new Promise((done) => setTimeout(done, 16)));
    this.reader = new Reader(lists, this.page);
  }

  get = () => this.state;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private set(next: Partial<ListState>) {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((l) => l());
  }

  /**
   * First call: the first page, then the rest in the background. Later (screen in front again, app opened again): looks
   * whether anything changed and only then replaces the list, in one step and as long as it was: the grid must not jump
   * under the finger. `force` = replace it in any case. Done = there is something to show.
   */
  load(force = false): Promise<void> {
    const run = ++this.run;
    this.opening = this.open(run, force)
      .catch(() => {
        // A list that is already on screen stays there.
        if (run === this.run && this.state.status === 'loading') this.set({ status: 'failed' });
      })
      .then(() => void this.readOn(run));
    return this.opening;
  }

  private async open(run: number, force: boolean): Promise<void> {
    const before = this.state;
    if (before.status === 'failed') this.set(EMPTY);
    const reader = new Reader(this.lists, this.page);
    let items = await reader.next(PAGE);
    if (run !== this.run) return;
    const had = before.items.length;
    if (!force && had && reader.facts.total === before.total && same(items, before.items)) return;
    while (items.length < had && !reader.done) {
      items = items.concat(await reader.next(CHUNK));
      if (run !== this.run) return;
    }
    this.reader = reader;
    this.set({ status: 'ready', items, complete: reader.done, ...reader.facts });
  }

  /** Up to 5,000, all a queue can hold. Beyond that only what is scrolled to: `more()`. */
  private async readOn(run: number): Promise<void> {
    while (this.state.status === 'ready' && !this.state.complete && this.state.items.length < MAX_QUEUE) {
      await this.pause();
      if (run !== this.run || !(await this.more())) return;
    }
  }

  /** The end of the grid is near (needed past 5,000 only). false = nothing more came. One read at a time. */
  async more(): Promise<boolean> {
    if (this.state.complete || this.state.status !== 'ready') return false;
    const { length } = this.state.items;
    const { reader } = this;
    this.appending ??= reader
      .next(CHUNK)
      .then((more) => {
        // The list was replaced meanwhile.
        if (reader === this.reader) this.set({ items: more.length ? this.state.items.concat(more) : this.state.items, complete: reader.done, ...reader.facts });
      })
      .catch(() => undefined)
      .finally(() => (this.appending = null));
    await this.appending;
    return reader !== this.reader || this.state.complete || this.state.items.length > length;
  }

  /**
   * What the queue gets when item `from` is tapped, or the whole list is cast (`from` 0): waits for what is still to be
   * read. Past 5,000 the 5,000 from that item on count (§3.2), so those are read too.
   */
  async all(from = 0): Promise<{ items: readonly MediaItem[]; total: number }> {
    const need = from < MAX_QUEUE ? MAX_QUEUE : from + MAX_QUEUE;
    if (this.state.status === 'loading') await this.opening;
    while (!this.state.complete && this.state.items.length < need && (await this.more()));
    return { items: this.state.items, total: this.state.total };
  }

  /** The screen is gone: no more reading ahead. `load` goes on. */
  stop(): void {
    this.run++;
  }
}

const same = (page: readonly MediaItem[], items: readonly MediaItem[]) => page.every((i, n) => i.key === items[n]?.key && i.modifiedAt === items[n]?.modifiedAt && i.name === items[n]?.name);

/** S-03: an album shows its photos and its videos. */
export const albumLists = (id: string): LibraryList[] => (['photo', 'video'] as const).map((kind) => ({ kind, group: { by: 'folder', id } }));
