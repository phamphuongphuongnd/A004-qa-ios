/** SMB shares added in S-09. The password is NOT here: secure storage under `smbSecretKey(id)`; the caller writes / deletes it. */
import { newId } from '../ids';
import { mapperOf, rawAll, rawGet, rawInsertRow, rawRun } from '../raw';
import { networkFolders } from '../schema';
import type { AppDb, NetworkFolderRow } from '../types';
import { cleanName } from './common';

const mapFolder = mapperOf(networkFolders);
export const smbSecretKey = (id: string) => `smb.${id}`;

export interface NetworkFolderInput {
  /** Anything people paste: `192.168.1.20`, `smb://nas/`, `\\NAS\Movies`. */
  host: string;
  share: string;
  path?: string;
  /** Empty = guest. */
  userName?: string | null;
  /** Empty = the shared folder's name. */
  name?: string;
}
export type NetworkFolderField = 'host' | 'share';
export type NetworkFolderFields = Omit<NetworkFolderRow, 'id' | 'createdAt'>;
export type NetworkFolderCheck = { ok: true; value: NetworkFolderFields } | { ok: false; missing: NetworkFolderField[] };

/** Cleans what was typed; run it before "Connecting…" so the test uses exactly what will be saved. */
export function checkNetworkFolder(input: NetworkFolderInput): NetworkFolderCheck {
  const parts = (s: string) => s.replace(/\\/g, '/').split('/').map((x) => x.trim()).filter(Boolean);
  const [host = '', ...afterHost] = parts(input.host.trim().replace(/^smb:/i, ''));
  // "\\NAS\Movies" pasted in the address box fills the shared folder when that box is empty.
  const [share = '', ...rest] = parts(input.share).length ? parts(input.share) : afterHost;
  const missing: NetworkFolderField[] = [];
  if (!host) missing.push('host');
  if (!share) missing.push('share');
  if (missing.length) return { ok: false, missing };
  const path = [...rest, ...parts(input.path ?? '')].join('/');
  return { ok: true, value: { host, share, path, userName: input.userName?.trim() || null, name: cleanName(input.name ?? '') || share } };
}

export function listNetworkFolders(db: AppDb): NetworkFolderRow[] {
  return rawAll(db, 'select * from network_folders order by name collate nocase, rowid', [], mapFolder);
}
export function getNetworkFolder(db: AppDb, id: string): NetworkFolderRow | null {
  return rawGet(db, 'select * from network_folders where id = ?', [id], mapFolder);
}
export function addNetworkFolder(db: AppDb, value: NetworkFolderFields, now: number): string {
  const id = newId();
  rawInsertRow(db, networkFolders, { ...value, id, createdAt: now });
  return id;
}
export function updateNetworkFolder(db: AppDb, id: string, v: NetworkFolderFields): void {
  rawRun(db, 'update network_folders set name = ?, host = ?, share = ?, path = ?, user_name = ? where id = ?', [v.name, v.host, v.share, v.path, v.userName, id]);
}
/** Favorites and playlists keep their entries ("Server offline"). */
export function deleteNetworkFolder(db: AppDb, id: string): void {
  rawRun(db, 'delete from network_folders where id = ?', [id]);
}
