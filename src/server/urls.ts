import { extensionForMime, extensionOf } from '@/media/mime';

/** 128 random bits: the only thing that stands between the files being cast and the rest of the network. */
export function tokenFrom(bytes: Uint8Array): string {
  if (bytes.length < 16) throw new Error('token needs 16 random bytes');
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Without 0 o 1 l i: people read this from the phone and type it with a TV remote. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** The 4 characters of the page's address (product.md S-11). The server locks out whoever tries them all. */
export function pageCodeFrom(randomBytes: (count: number) => Uint8Array): string {
  let code = '';
  while (code.length < 4) {
    // Values at the end of the range are thrown away, so that every letter is equally likely.
    for (const b of randomBytes(8)) if (b < 248 && code.length < 4) code += LETTERS[b % LETTERS.length];
  }
  return code;
}

/**
 * Last part of a link. Plain ASCII, because some TVs fail on %-escapes, and always with an extension, because some decide
 * by it. The server only looks at the number before it, so two files may end up with the same name here.
 */
export function urlFileName(fileName: string, mime: string): string {
  const ext = extensionOf(fileName) || extensionForMime(mime) || 'bin';
  const base = fileName
    .slice(0, extensionOf(fileName) ? -(ext.length + 1) : undefined)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'media'}.${ext}`;
}
