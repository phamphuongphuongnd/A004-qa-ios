import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Real answers of Kodi 21.3 on the lab PC, with names, addresses and UUIDs replaced. */
export function kodi(name: string): string {
  return readFileSync(join(__dirname, '__fixtures__', `kodi-${name}.xml`), 'utf8');
}
export const utf8 = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));
