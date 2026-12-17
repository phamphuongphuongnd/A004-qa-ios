import { requireOptionalNativeModule } from 'expo';
import * as SecureStore from 'expo-secure-store';

import type { NetworkFolderRow } from '@/db/types';
import { kindOf, mimeOf } from '@/media/mime';
import { subtitleFilesFor } from '@/media/subtitles';
import type { MediaItem } from '@/media/types';
import { SourceError, type SidecarSubtitle, type SourceErrorCode } from '@/net/sourceError';

import { joinPath, parseSmbAddress, smbKey, smbUri } from './address';

type Entry = [name: string, isFolder: boolean, size: number, modifiedAt: number];

/** modules/tvbeam-smb, Android only. */
export interface TVBeamSmbNative {
  mount(id: string, host: string, port: number, share: string, user: string | null, password: string): Promise<void>;
  unmount(id: string): Promise<void>;
  check(host: string, port: number, share: string, user: string | null, password: string, path: string): Promise<void>;
  list(id: string, path: string): Promise<Entry[]>;
}
export interface PasswordStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** A row of `network_folders`. `host` may carry a port: `192.168.1.20:1445`. */
export type SmbFolder = Pick<NetworkFolderRow, 'id' | 'name' | 'host' | 'share' | 'path' | 'userName'>;
export interface SmbListing {
  folders: { name: string; path: string }[];
  items: MediaItem[];
}

const CODES: SourceErrorCode[] = ['unreachable', 'signIn', 'noAccess', 'shareMissing', 'notFound', 'unknown'];
const passwordKey = (id: string) => `smb.${id}`;
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

export class SmbSource {
  private readonly mounted = new Map<string, Promise<void>>();

  constructor(
    private readonly native: TVBeamSmbNative | null,
    private readonly passwords: PasswordStore,
  ) {}

  /** false on iPhone: network folders are in the Files app there (S-07). */
  get available(): boolean {
    return this.native !== null;
  }

  /** "Save" in S-09, before anything is stored. Rejects with SourceError. */
  async check(folder: Omit<SmbFolder, 'id' | 'name'>, password: string): Promise<void> {
    const { host, port } = address(folder.host);
    await this.call((n) => n.check(host, port, folder.share, folder.userName, password, joinPath(folder.path)));
  }

  /** `password` '' for a guest. Call after the row is in the database, and again after an edit. */
  async savePassword(folderId: string, password: string): Promise<void> {
    if (password) await this.passwords.set(passwordKey(folderId), password);
    else await this.passwords.remove(passwordKey(folderId));
    await this.unmount(folderId);
  }

  /** For the check of an edit where the password field was left alone. '' = there is none. Never show or log it. */
  async savedPassword(folderId: string): Promise<string> {
    return (await this.passwords.get(passwordKey(folderId))) ?? '';
  }

  /** "Remove network folder". */
  async forget(folderId: string): Promise<void> {
    await this.passwords.remove(passwordKey(folderId));
    await this.unmount(folderId);
  }

  /**
   * Must run before anything reads an `smb://` address of this folder: the phone's server, the format check, subtitles.
   * Listing does it by itself; for a queue or favorites restored after a start, call it first. Cheap when done already.
   */
  mount(folder: SmbFolder): Promise<void> {
    let m = this.mounted.get(folder.id);
    if (!m) {
      m = this.open(folder);
      this.mounted.set(folder.id, m);
      m.catch(() => this.mounted.delete(folder.id));
    }
    return m;
  }

  /** `path` inside the network folder; folders first, then photos, videos and music, by name. */
  async list(folder: SmbFolder, path = ''): Promise<SmbListing> {
    await this.mount(folder);
    const full = joinPath(folder.path, path);
    const entries = (await this.call((n) => n.list(folder.id, full))).filter(([name]) => !name.startsWith('.'));
    const shown = full.split('/').pop() || folder.name;
    return {
      folders: entries
        .filter(([name, isFolder]) => isFolder && !name.startsWith('@')) // @eaDir and friends: thumbnails of a Synology
        .map(([name]) => ({ name, path: joinPath(path, name) }))
        .sort(byName),
      items: entries.flatMap((e) => (e[1] ? [] : (toItem(folder, full, shown, e) ?? []))).sort(byName),
    };
  }

  /** `.srt` / `.vtt` with the name of the video, in the same folder. */
  async subtitles(folder: SmbFolder, item: MediaItem): Promise<SidecarSubtitle[]> {
    const path = item.key.slice(smbKey(folder.id, '').length);
    const parent = path.split('/').slice(0, -1).join('/');
    await this.mount(folder);
    const names = (await this.call((n) => n.list(folder.id, parent))).filter((e) => !e[1]).map((e) => e[0]);
    return subtitleFilesFor(item.name, names).map(({ name, language }) => ({
      uri: smbUri(folder.id, joinPath(parent, name)),
      name,
      mime: mimeOf(name) ?? 'text/srt',
      language,
    }));
  }

  private async unmount(folderId: string): Promise<void> {
    this.mounted.delete(folderId);
    await this.native?.unmount(folderId);
  }

  private async open(folder: SmbFolder): Promise<void> {
    const { host, port } = address(folder.host);
    const password = folder.userName === null ? '' : ((await this.passwords.get(passwordKey(folder.id))) ?? '');
    await this.call((n) => n.mount(folder.id, host, port, folder.share, folder.userName, password));
  }

  private async call<T>(work: (native: TVBeamSmbNative) => Promise<T>): Promise<T> {
    if (!this.native) throw new SourceError('notOnThisPhone', 'use the Files app on iPhone');
    try {
      return await work(this.native);
    } catch (e) {
      const { code, message } = e as { code?: string; message?: string };
      throw new SourceError(CODES.find((c) => c === code) ?? 'unknown', message);
    }
  }
}

function address(host: string): { host: string; port: number } {
  const a = parseSmbAddress(host);
  if (!a) throw new SourceError('unreachable', 'not a server address');
  return a;
}

function toItem(folder: SmbFolder, parent: string, shown: string, [name, , sizeBytes, modifiedAt]: Entry): MediaItem | null {
  const mime = mimeOf(name);
  const kind = kindOf(mime);
  if (!kind) return null;
  const path = joinPath(parent, name);
  return {
    key: smbKey(folder.id, path),
    kind,
    source: 'smb',
    sourceId: folder.id,
    uri: smbUri(folder.id, path),
    name,
    folder: shown,
    mime,
    sizeBytes,
    modifiedAt,
  };
}

export const smb = new SmbSource(requireOptionalNativeModule<TVBeamSmbNative>('TVBeamSmb'), {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
  remove: (k) => SecureStore.deleteItemAsync(k),
});
