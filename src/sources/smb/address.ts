/** What people type in "Server address" (S-09): `192.168.1.20`, `nas.local`, `\\NAS\Movies`, `smb://nas:1445/`. */
export interface SmbAddress {
  host: string;
  port: number;
  /** Given when the address went on into a folder. */
  share?: string;
  path?: string;
}

export const SMB_PORT = 445;

export function parseSmbAddress(input: string): SmbAddress | null {
  const parts = input
    .trim()
    .replace(/^smb:/i, '')
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean);
  // No `user@host`: it would put a user name on screen and in the database.
  const m = /^([^\s:@]+)(?::(\d{1,5}))?$/.exec(parts[0] ?? '');
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : SMB_PORT;
  if (port < 1 || port > 65535) return null;
  return { host: m[1], port, share: parts[1], path: parts.length > 2 ? parts.slice(2).join('/') : undefined };
}

/** `smb://<folder id>/<path>`: every part encoded, no address or user inside (src/media/types.ts). */
export function smbUri(folderId: string, path: string): string {
  return `smb://${encodeURIComponent(folderId)}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export const smbKey = (folderId: string, path: string) => `smb:${folderId}/${path}`;

export const joinPath = (...parts: string[]) =>
  parts
    .flatMap((p) => p.split(/[\\/]/))
    .filter(Boolean)
    .join('/');
