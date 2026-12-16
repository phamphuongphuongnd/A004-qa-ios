/** Bytes of a subtitle file → text. UTF-8 and UTF-16 are certain; the Windows code pages have to be guessed. */
import { WINDOWS } from './codePages';

/** null when the bytes are not valid UTF-8. */
function utf8(b: Uint8Array, lenient: boolean): string | null {
  let out = '';
  let chunk: number[] = [];
  for (let i = 0; i < b.length; ) {
    const c = b[i]!;
    const extra = c < 0x80 ? 0 : c >= 0xc2 && c < 0xe0 ? 1 : c >= 0xe0 && c < 0xf0 ? 2 : c >= 0xf0 && c < 0xf5 ? 3 : -1;
    let code = extra === 0 ? c : c & (0x3f >> extra);
    let good = extra >= 0 && (i + extra < b.length || extra === 0);
    for (let k = 1; good && k <= extra; k++) {
      const next = b[i + k]!;
      good = (next & 0xc0) === 0x80;
      code = (code << 6) | (next & 0x3f);
    }
    if (!good) {
      if (!lenient) return null;
      chunk.push(0xfffd);
      i++;
    } else {
      if (code > 0xffff) chunk.push(0xd7c0 + (code >> 10), 0xdc00 + (code & 0x3ff));
      else chunk.push(code);
      i += extra + 1;
    }
    if (chunk.length > 4000) {
      out += String.fromCharCode(...chunk);
      chunk = [];
    }
  }
  return out + String.fromCharCode(...chunk);
}

function utf16(b: Uint8Array, bigEndian: boolean): string {
  let out = '';
  for (let i = 0; i + 1 < b.length; i += 2) out += String.fromCharCode(bigEndian ? (b[i]! << 8) | b[i + 1]! : (b[i + 1]! << 8) | b[i]!);
  return out;
}

/** Text inside films: UTF-8 by the standards, UTF-16 when it says so. Never fails. */
export function decodeUtf8OrUtf16(b: Uint8Array): string {
  if (b[0] === 0xfe && b[1] === 0xff) return utf16(b.subarray(2), true);
  if (b[0] === 0xff && b[1] === 0xfe) return utf16(b.subarray(2), false);
  return utf8(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b, true)!;
}

/** `language` (from the file name) settles the code page when the bytes alone are ambiguous. */
export function decodeSubtitleBytes(b: Uint8Array, language?: string): string {
  const bom = (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf);
  if (bom) return decodeUtf8OrUtf16(b);
  // UTF-16 without its mark: digits, line breaks and "-->" leave every other byte zero.
  const sample = b.subarray(0, 2000);
  let even = 0;
  let odd = 0;
  sample.forEach((v, i) => {
    if (v === 0) {
      if (i % 2) odd++;
      else even++;
    }
  });
  if (odd > sample.length / 8 && even < odd / 4) return utf16(b, false);
  if (even > sample.length / 8 && odd < even / 4) return utf16(b, true);
  return utf8(b, false) ?? windows(b, codePage(b, language));
}

function windows(b: Uint8Array, page: number): string {
  const table = WINDOWS[page]!;
  let out = '';
  for (const c of b) out += c < 0x80 ? String.fromCharCode(c) : table[c - 0x80]!;
  return page === 1258 ? out.normalize('NFC') : out; // Vietnamese: letter and tone are two bytes
}

/** Latin alphabets: the accented letters each language uses. Order = who wins a tie. */
const LATIN: [page: number, languages: string, letters: string][] = [
  [1252, 'fr', 'éèàêçîôùûëïœâ'],
  [1252, 'es ca gl eu', 'áéíóúñü¿¡'],
  [1252, 'de', 'äöüß'],
  [1252, 'pt', 'ãõáâàçéêíóôú'],
  [1252, 'it', 'àèéìòù'],
  [1252, 'sv da nb nn no fi', 'åäöæøé'],
  [1252, 'nl en is id ms', 'éëïóöüèáíúýþðæ'],
  [1250, 'pl', 'ąćęłńóśźż'],
  [1250, 'cs sk', 'ěščřžýáíéúůďťňóľĺôäŕ'],
  [1250, 'hu', 'áéíóöőúüű'],
  [1250, 'ro', 'ăâîşţ'],
  [1250, 'hr sl bs', 'čćđšž'],
  [1254, 'tr az', 'çğıöşüâ'],
  [1257, 'lt lv et', 'ąčęėįšųūžāēģīķļņõäöü'],
  [1258, 'vi', 'ăâđêôơưéèàáíìúùóòýãõ\u0300\u0301\u0303\u0309\u0323'],
];
/** Other alphabets: their ten most frequent letters. */
const OTHER: [page: number, languages: string, letters: string][] = [
  [1251, 'ru uk bg sr mk be', 'оеаинтсрвлі'],
  [1253, 'el', 'αοιετσνηυρς'],
  [1255, 'he', 'יוהלאתרבמש'],
  [1256, 'ar fa ur', 'اليمنترودبعه'],
];
/**
 * Vietnamese is in both races: a toned letter takes two bytes, so short lines can have fewer plain letters than others.
 * Its list is complete (real text scores 100 %), theirs are not: below 90 % it is one of them.
 */
const DENSE = [...OTHER, ...LATIN.filter(([page]) => page === 1258)];

function codePage(b: Uint8Array, language?: string): number {
  const base = language?.split('-')[0];
  if (base) {
    const known = [...LATIN, ...OTHER].find(([, languages]) => languages.split(' ').includes(base));
    if (known) return known[0];
  }
  const counts = new Array<number>(128).fill(0);
  let high = 0;
  let plain = 0;
  for (const c of b) {
    if (c >= 0xa0 || c === 0x8a || c === 0x8c || c === 0x8e || (c > 0x99 && c < 0xa0)) {
      counts[c - 0x80]!++; // 0x80–0x99 is mostly quotes and dashes, the same on every page
      high++;
    } else if ((c | 32) >= 97 && (c | 32) <= 122) plain++;
  }
  let best = 1252;
  let bestShare = 0;
  const dense = high > plain;
  for (const [page, , letters] of dense ? DENSE : LATIN) {
    const table = WINDOWS[page]!;
    let hits = 0;
    counts.forEach((n, i) => {
      if (n && letters.includes(table[i]!.toLowerCase())) hits += n;
    });
    const share = hits / (high || 1);
    if (dense && page === 1258 && share < 0.9) continue;
    if (share > bestShare + 0.001) {
      best = page;
      bestShare = share;
    }
  }
  return best;
}

/** Text of an ASS / SSA block: nine fields, then the words with {\styling} in between. */
export function assText(line: string): string {
  let at = -1;
  for (let i = 0; i < 8; i++) {
    at = line.indexOf(',', at + 1);
    if (at < 0) return '';
  }
  const words = line.slice(at + 1);
  if (/\{[^}]*\\p[1-9]/.test(words)) return ''; // a drawing, not words
  const top = /\{[^}]*\\an[789]/.test(words) ? '{\\an8}' : '';
  return top + words.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
}
