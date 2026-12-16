/** JPEG header: size, which way is up, and whether old TVs can decode it. */
import { ascii, u16, u32, WindowReader, type ByteReader } from './reader';

export interface JpegInfo {
  /** As stored, before turning. */
  width: number;
  height: number;
  /** EXIF 1–8; 1 = already upright. */
  orientation: number;
  progressive: boolean;
  /** 1 grey, 3 colour, 4 print colours (CMYK). */
  components: number;
}

export async function readJpeg(reader: ByteReader): Promise<JpegInfo | null> {
  const r = new WindowReader(reader);
  if (u16(await r.get(0, 2), 0) !== 0xffd8) return null;
  let orientation = 1;
  for (let at = 2; ; ) {
    const h = await r.get(at, 10);
    if (h.length < 10 || h[0] !== 0xff) return null;
    const marker = h[1]!;
    if (marker === 0xff) {
      at++; // padding
      continue;
    }
    const length = u16(h, 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: u16(h, 7), height: u16(h, 5), orientation, progressive: marker !== 0xc0 && marker !== 0xc1, components: (await r.get(at + 9, 1))[0]! };
    }
    if (marker === 0xda || marker === 0xd9 || length < 2) return null;
    if (marker === 0xe1 && orientation === 1) orientation = exifOrientation(await r.get(at + 4, length - 2));
    at += 2 + length;
  }
}

/** `b` = the content of the APP1 segment. Anything odd counts as upright. */
export function exifOrientation(b: Uint8Array): number {
  if (ascii(b, 0, 6) !== 'Exif\0\0') return 1;
  const t = b.subarray(6);
  const little = ascii(t, 0, 2) === 'II';
  const n16 = (at: number) => (little ? (t[at] ?? 0) | ((t[at + 1] ?? 0) << 8) : u16(t, at));
  const n32 = (at: number) => (little ? n16(at) + n16(at + 2) * 65536 : u32(t, at));
  const list = n32(4);
  for (let i = 0; i < n16(list); i++) {
    const at = list + 2 + i * 12;
    if (at + 12 > t.length) return 1;
    if (n16(at) === 0x0112) {
      const value = n16(at + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}
