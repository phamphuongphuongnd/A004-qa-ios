/**
 * Which saved items cannot be played now (product.md §3.10): `gone` = "File not found", `offline` = "Server offline".
 * Only looks; nothing leaves a list without "Remove". When the app may not see the phone's library, nothing is called
 * gone: "Remove" would empty the playlist of a person who only took a permission back.
 */
import { db, getNetworkFolder } from '@/db';
import { mapLimited } from '@/media/reader';
import type { MediaItem } from '@/media/types';
import type { SourceError } from '@/net/sourceError';
import { itemStillKnown, itemStillOpens } from '@/sources/files';
import { libraryAccess } from '@/sources/library';
import { mediaServers } from '@/sources/mediaServer';
import { smb, type SmbFolder } from '@/sources/smb';

export type Lost = 'gone' | 'offline';
/** null = it is there. Not told = not known, and then it is drawn like any other. */
export type Tell = (key: string, lost: Lost | null) => void;

export interface LostDeps {
  access: typeof libraryAccess;
  opens: typeof itemStillOpens;
  known: typeof itemStillKnown;
  folder(id: string): SmbFolder | null | undefined;
  smb: Pick<typeof smb, 'list'>;
  servers: Pick<typeof mediaServers, 'open'>;
}
const real: LostDeps = { access: libraryAccess, opens: itemStillOpens, known: itemStillKnown, folder: (id) => getNetworkFolder(db, id), smb, servers: mediaServers };

/** Files opened at the same time. More would make the list stutter while it is scrolled. */
const AT_ONCE = 4;

/**
 * Opening these costs nothing, and is the surest answer. An iPhone photo (`ph://`) or a file of Google Drive would be
 * downloaded just to look: the phone is only asked whether it knows them.
 */
const LOCAL = /^content:\/\/(media|com\.android\.(externalstorage|providers\.(media|downloads))\.documents)\//;

const put = (groups: Map<string, MediaItem[]>, key: string, item: MediaItem) => {
  const group = groups.get(key);
  if (group) group.push(item);
  else groups.set(key, [item]);
};
const isGone = (e: unknown) => (e as SourceError | null)?.code === 'notFound';

export async function findLost(items: readonly MediaItem[], signal: AbortSignal, tell: Tell, deps: LostDeps = real): Promise<void> {
  const say: Tell = (key, lost) => void (signal.aborted || tell(key, lost));
  const phone: MediaItem[] = [];
  const network = new Map<string, MediaItem[]>();
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    if (item.source !== 'smb' && item.source !== 'mediaServer') phone.push(item);
    else {
      const id = `${item.source}:${item.sourceId ?? ''}`;
      put(network, id, item);
    }
  }
  await Promise.all([onPhone(phone, signal, say, deps), ...[...network.values()].map((of) => (of[0]!.source === 'smb' ? inFolder(of, signal, say, deps) : onServer(of, signal, say, deps)))]);
}

async function onPhone(items: MediaItem[], signal: AbortSignal, say: Tell, deps: LostDeps) {
  const all = new Map<string, Promise<boolean>>();
  /** Photos and videos are one permission, music is another. */
  const sees = (item: MediaItem) => {
    const which = item.kind === 'audio' ? 'audio' : 'photo';
    let a = all.get(which);
    if (!a) all.set(which, (a = deps.access(which).then((x) => x === 'all', () => false)));
    return a;
  };
  await mapLimited(items, AT_ONCE, async (item) => {
    if (signal.aborted || (item.source === 'library' && !(await sees(item)))) return;
    // Not readable for another reason, or not known: a tap says which.
    say(item.key, (await (LOCAL.test(item.uri) ? deps.opens(item) : deps.known(item))) === 'gone' ? 'gone' : null);
  });
}

/** One listing per folder instead of one question per file. */
async function inFolder(items: MediaItem[], signal: AbortSignal, say: Tell, deps: LostDeps) {
  const folder = deps.folder(items[0]!.sourceId ?? '');
  if (!folder) return items.forEach((i) => say(i.key, 'gone'));
  const start = `smb:${folder.id}/`;
  const parents = new Map<string, MediaItem[]>();
  for (const i of items) {
    const parent = i.key.slice(start.length).split('/').slice(0, -1).join('/');
    put(parents, parent, i);
  }
  let off = false;
  for (const [parent, of] of parents) {
    if (signal.aborted) return;
    if (!off) {
      try {
        const there = new Set((await deps.smb.list({ ...folder, path: '' }, parent)).items.map((i) => i.key));
        of.forEach((i) => say(i.key, there.has(i.key) ? null : 'gone'));
        continue;
      } catch (e) {
        if (isGone(e)) {
          of.forEach((i) => say(i.key, 'gone'));
          continue;
        }
        // Each further folder would take as long to not answer.
        off = true;
      }
    }
    of.forEach((i) => say(i.key, 'offline'));
  }
}

async function onServer(items: MediaItem[], signal: AbortSignal, say: Tell, deps: LostDeps) {
  let off = false;
  try {
    const server = await deps.servers.open({ id: items[0]!.sourceId ?? '', name: '', descriptionUrl: '' }, signal);
    await mapLimited(items, AT_ONCE, async (item) => {
      if (signal.aborted) return;
      if (!off) {
        try {
          say(item.key, (await server.refresh(item, signal)) ? null : 'gone');
          return;
        } catch (e) {
          if (isGone(e)) return say(item.key, 'gone');
          off = true;
        }
      }
      say(item.key, 'offline');
    });
  } catch {
    items.forEach((i) => say(i.key, 'offline'));
  }
}
