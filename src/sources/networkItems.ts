/**
 * Items of media servers and network folders, just before they are used: they may come from Favorites, a playlist or a
 * queue saved days ago. Plugs into `createMediaPreparer` (src/media/preparer.ts) as `resolveSource` and
 * `findSubtitleFile`.
 */
import type { MediaItem } from '@/media/types';
import { SourceError } from '@/net/sourceError';
import { MediaError } from '@/state/ports';

import type { MediaServer, MediaServerBrowser } from './mediaServer';
import type { SmbFolder, SmbSource } from './smb/smb';

export interface NetworkItemsDeps {
  servers: { open(server: MediaServer, signal: AbortSignal): Promise<MediaServerBrowser> };
  smb: Pick<SmbSource, 'mount' | 'subtitles'>;
  /** The row of `network_folders`; empty when it was removed: `(id) => getNetworkFolder(db, id)`. */
  folder(id: string): SmbFolder | null | undefined;
}

export function createNetworkItems(deps: NetworkItemsDeps) {
  /** One open server per UDN: finding it again takes seconds, asking it takes milliseconds. */
  const open = new Map<string, Promise<MediaServerBrowser>>();

  const browser = (item: MediaItem, signal: AbortSignal): Promise<MediaServerBrowser> => {
    const id = item.sourceId ?? '';
    let b = open.get(id);
    if (!b) {
      // Only the UDN is remembered with an item; the address is searched.
      b = deps.servers.open({ id, name: '', descriptionUrl: '' }, signal);
      open.set(id, b);
      b.catch(() => open.delete(id));
    }
    return b;
  };

  /** A server that restarted has another port: forget the old one and look again, once. */
  async function ask<T>(item: MediaItem, signal: AbortSignal, work: (b: MediaServerBrowser) => Promise<T>): Promise<T> {
    const known = open.has(item.sourceId ?? '');
    try {
      return await work(await browser(item, signal));
    } catch (e) {
      const gone = e instanceof SourceError && (e.code === 'unreachable' || e.code === 'cancelled');
      if (gone) open.delete(item.sourceId ?? '');
      if (!known || !gone || signal.aborted) throw e;
      return work(await browser(item, signal));
    }
  }

  const folderOf = (item: MediaItem): SmbFolder => {
    const folder = item.sourceId === undefined ? undefined : deps.folder(item.sourceId);
    if (!folder) throw new MediaError('notFound', 'this network folder was removed');
    return folder;
  };

  return {
    /** The same item with a link that works today. Throws MediaError. Items of the phone come back as they are. */
    async resolveSource(item: MediaItem, signal: AbortSignal): Promise<MediaItem> {
      try {
        if (item.source === 'smb') {
          await deps.smb.mount(folderOf(item));
          return item;
        }
        if (item.source !== 'mediaServer') return item;
        const fresh = await ask(item, signal, (b) => b.refresh(item, signal));
        if (!fresh) throw new MediaError('notFound');
        return fresh;
      } catch (e) {
        if (e instanceof MediaError) throw e;
        throw new MediaError(e instanceof SourceError && e.code === 'notFound' ? 'notFound' : 'offline', (e as Error).message);
      }
    },

    /**
     * The subtitles that turn on by themselves: the name of the video, alone or with a language. `Movie 2.srt` next to
     * `Movie.mkv` belongs to another film. A failure here must not stop the film: null.
     */
    async findSubtitleFile(item: MediaItem, signal: AbortSignal): Promise<{ uri: string; name: string } | null> {
      if (item.kind !== 'video') return null;
      try {
        if (item.source === 'mediaServer') {
          const [first] = await ask(item, signal, (b) => b.subtitles(item, signal));
          return first ? { uri: first.uri, name: first.name } : null;
        }
        if (item.source !== 'smb') return null;
        const stem = item.name.replace(/\.[^.]+$/, '').toLowerCase();
        const found = (await deps.smb.subtitles(folderOf(item), item)).find(
          (s) => s.language !== undefined || s.name.replace(/\.[^.]+$/, '').toLowerCase() === stem,
        );
        return found ? { uri: found.uri, name: found.name } : null;
      } catch {
        return null;
      }
    },
  };
}
