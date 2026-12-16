/** Small byte helpers shared by the three makers' protocols. */
const encoder = new TextEncoder();
export const utf8 = (text: string): Uint8Array => encoder.encode(text);
/** A fresh decoder each time: broken bytes of one message must not leak into the next. */
export const fromUtf8 = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/** null when `hex` is not pairs of hexadecimal digits. */
export function fromHex(hex: string): Uint8Array | null {
  if (hex.length % 2 || !/^[0-9a-f]*$/i.test(hex)) return null;
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[n >> 18]! + B64[(n >> 12) & 63]! + (i + 1 < bytes.length ? B64[(n >> 6) & 63]! : '=') + (i + 2 < bytes.length ? B64[n & 63]! : '=');
  }
  return out;
}
export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const c of clean) {
    value = ((value << 6) | B64.indexOf(c)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 0xff;
    }
  }
  return out;
}

/** The text without its last visible character: "👨‍👩‍👧" and "ệ" typed as several code points go as one. */
export function dropLastChar(text: string): string {
  const chars = graphemes(text);
  return chars.slice(0, -1).join('');
}
function graphemes(text: string): string[] {
  // Hermes has no Intl.Segmenter on every platform: join marks, skin tones, joiners and flag pairs by hand.
  const out: string[] = [];
  let joinNext = false;
  let flag = false;
  for (const c of text) {
    const cp = c.codePointAt(0)!;
    const extends_ = /\p{M}/u.test(c) || cp === 0x200d || (cp >= 0x1f3fb && cp <= 0x1f3ff) || (cp >= 0xe0020 && cp <= 0xe007f);
    const regional = cp >= 0x1f1e6 && cp <= 0x1f1ff;
    if (out.length && (extends_ || joinNext || (regional && flag))) {
      out[out.length - 1] += c;
      flag = false;
    } else {
      out.push(c);
      flag = regional;
    }
    joinNext = cp === 0x200d;
  }
  return out;
}
