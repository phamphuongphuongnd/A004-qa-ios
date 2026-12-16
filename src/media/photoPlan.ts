/** Which photos go to the TV as they are, and how big the others become (product.md §3.3, §3.4). Pure. */
import type { JpegInfo } from './jpeg';

export type PhotoQuality = 'standard' | 'high';
export type Turn = 0 | 90 | 180 | 270;

export const SCREEN: Record<PhotoQuality, { width: number; height: number }> = {
  standard: { width: 1920, height: 1080 },
  high: { width: 3840, height: 2160 },
};

/** Upright size after EXIF orientation and the user's own turn. */
export function uprightSize(size: { width: number; height: number }, orientation: number, turn: Turn) {
  const swap = orientation >= 5 !== (turn === 90 || turn === 270);
  return swap ? { width: size.height, height: size.width } : { width: size.width, height: size.height };
}

/** Fits inside the screen, never enlarged, at least 1 pixel. */
export function fitScreen(size: { width: number; height: number }, quality: PhotoQuality) {
  const box = SCREEN[quality];
  const scale = Math.min(1, box.width / size.width, box.height / size.height);
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
}

/**
 * Only a plain upright JPEG that already fits is sent untouched. TVs ignore EXIF (photos lie on their side), many DLNA
 * TVs show nothing for progressive or CMYK JPEG, and everything else (HEIC, RAW, PNG, WebP, GIF) is hit and miss.
 */
export function sendAsIs(jpeg: JpegInfo | null, quality: PhotoQuality, turn: Turn): boolean {
  if (!jpeg || turn !== 0 || jpeg.orientation !== 1 || jpeg.progressive || jpeg.components === 4) return false;
  return jpeg.width <= SCREEN[quality].width && jpeg.height <= SCREEN[quality].height;
}
