/**
 * One folder on a media server or a network folder (S-08), without a look. Same shape as the lists of src/features/library,
 * so a tap, "Cast all" and the menu work alike (`actions.ts` there). Reads the first page at once, the rest when it is
 * scrolled to or cast: a server in the home may hold thousands of files, and every page wakes its disk.
 */
import type { NetworkFolderRow } from '@/db';
import type { ListState } from '@/features/library/listLoader';
import type { MediaItem } from '@/media/types';
import { SourceError, type SourceErrorCode } from '@/net/sourceError';
import { QUEUE_LIMIT } from '@/queue/queue';
import { mediaServers, ROOT_FOLDER, type MediaServer, type MediaServerBrowser } from '@/sources/mediaServer';
import { smb } from '@/sources/smb';

/** A step of the path: an object of the server, or the path inside a network folder. */
export interface Step {
  id: string;
  name: string;
}
export interface SubFolder extends Step {
  count?: number;
}
export interface FolderState extends ListState {
  folders: readonly SubFolder[];
  error: SourceErrorCode | null;
}
interface Page {
  folders: SubFolder[];
  items: MediaItem[];
  next: number | null;
}
export interface FolderSource {
  page(step: Step | null, start: number, signal: AbortSignal): Promise<Page>;
}

/** Opening a server asks for its description: once, not at every folder. */
const browsers = new Map<string, Promise<MediaServerBrowser>>();
export const closeServers = () => browsers.clear();

export function serverSource(server: MediaServer): FolderSource {
  const open = () => {
    let b = browsers.get(server.id);
    if (!b) {
      // Not with the signal of one screen: the next one waits for the same answer.
      b = mediaServers.open(server, new AbortController().signal);
      browsers.set(server.id, b);
      b.catch(() => browsers.delete(server.id));
    }
    return b;
  };
  return {
    async page(step, start, signal) {
      const folder = { id: step?.id ?? ROOT_FOLDER, name: step?.name ?? server.name };
      const known = browsers.has(server.id);
      try {
        return await (await open()).list(folder, start, signal);
      } catch (e) {
        // It may have started again with another address since it was opened: `open` looks for it.
        if (!known || signal.aborted || codeOf(e) !== 'unreachable') throw e;
        browsers.delete(server.id);
        return (await open()).list(folder, start, signal);
      }
    },
  };
}

export const smbSource = (row: NetworkFolderRow): FolderSource => ({
  async page(step) {
    const { folders, items } = await smb.list(row, step?.id ?? '');
    return { folders: folders.map((f) => ({ id: f.path, name: f.name })), items, next: null };
  },
});

const codeOf = (e: unknown): SourceErrorCode => (e instanceof SourceError ? e.code : 'unknown');
const EMPTY: FolderState = { status: 'loading', items: [], folders: [], total: 0, counts: {}, durationMs: undefined, complete: false, error: null };

export class FolderList {
  private state = EMPTY;
  private readonly listeners = new Set<() => void>();
  private stop = new AbortController();
  private next: number | null = null;
  private opening: Promise<void> | null = null;
  private appending: Promise<boolean> | null = null;
  private seen = new Set<string>();

  constructor(
    private readonly source: FolderSource,
    private readonly step: Step | null,
  ) {}

  get = () => this.state;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private set(next: FolderState) {
    this.state = next;
    this.listeners.forEach((l) => l());
  }

  /** From the start; also "Try again". Never rejects. */
  load(): Promise<void> {
    this.close();
    const { signal } = (this.stop = new AbortController());
    this.seen = new Set();
    if (this.state !== EMPTY) this.set(EMPTY);
    this.appending = null;
    this.opening = this.read(0, signal).then(
      (p) => void (signal.aborted || this.add(p)),
      (e) => void (signal.aborted || this.set({ ...EMPTY, status: 'failed', error: codeOf(e) })),
    );
    return this.opening;
  }
  /** The screen is gone. */
  close(): void {
    this.stop.abort();
  }

  /** Skips pages with nothing the app can show: texts, programs. */
  private async read(start: number, signal: AbortSignal): Promise<Page> {
    let at = start;
    let p = await this.source.page(this.step, at, signal);
    while (!signal.aborted && p.next !== null && p.next > at && !p.folders.length && !p.items.length) {
      at = p.next;
      p = await this.source.page(this.step, at, signal);
    }
    return p;
  }

  private add({ folders, items, next }: Page): boolean {
    const fresh = <T>(list: readonly T[], key: (x: T) => string) => list.filter((x) => !this.seen.has(key(x)) && this.seen.add(key(x)));
    const f = fresh(folders, (x) => `folder:${x.id}`);
    const i = fresh(items, (x) => x.key);
    // A server that ignores where to start would send its first page for ever.
    this.next = f.length + i.length ? next : null;
    const all = i.length ? this.state.items.concat(i) : this.state.items;
    this.set({ ...EMPTY, status: 'ready', folders: f.length ? this.state.folders.concat(f) : this.state.folders, items: all, total: all.length + (this.next === null ? 0 : 1), complete: this.next === null });
    return f.length + i.length > 0;
  }

  /** The end of the list is near. false = nothing more came (the next scroll asks again). One read at a time. */
  more(): Promise<boolean> {
    if (this.state.status !== 'ready' || this.next === null) return Promise.resolve(false);
    const { signal } = this.stop;
    this.appending ??= this.read(this.next, signal)
      .then((p) => !signal.aborted && this.add(p), () => false)
      .finally(() => {
        if (!signal.aborted) this.appending = null;
      });
    return this.appending;
  }

  /** What the queue gets: the files of this folder without its subfolders, 5,000 from `from` on. `total` is one more while there is more. */
  async all(from = 0): Promise<{ items: readonly MediaItem[]; total: number }> {
    if (this.state.status === 'loading') await this.opening;
    while (!this.state.complete && this.state.items.length < from + QUEUE_LIMIT && (await this.more()));
    return { items: this.state.items, total: this.state.total };
  }
}

/** Screens that show a network folder now: S-09 changed how to get in, so they read again. */
const shown = new Map<FolderList, string>();
export function showing(list: FolderList, networkFolderId: string | null): () => void {
  if (networkFolderId) shown.set(list, networkFolderId);
  return () => void shown.delete(list);
}
export const networkFolderChanged = (id: string) => shown.forEach((of, list) => void (of === id && list.load()));
