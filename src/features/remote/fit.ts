/**
 * Sizes of S-23. The buttons have to be on one screen of 360 × 800 with the tabs and the Beta note; where they cannot (320 × 640,
 * big text, mini-player) the page scrolls. Pure: the numbers are tested. Mockup: D-pad 236, keys 72 × 62.
 */
export const PAD = { min: 188, max: 236 } as const;
export const MEDIA_HEIGHT = 48;

export interface RemoteFit {
  pad: number;
  /** Between the blocks. */
  gap: number;
  keyHeight: number;
  /** All of it at once: nothing to scroll, and a finger that slides on a key does not move the page. */
  fits: boolean;
}

/** An icon of 20 over a word of 12 sp, with room around them. */
export const keyHeightFor = (fontScale: number): number => Math.max(62, Math.ceil(44 + 16 * Math.min(fontScale, 2)));

/** `room` = from under the tools to the bottom edge. `rows` of keys beside "Vol": 2, or 1 when there is no column. */
export function fitRemote({ room, fontScale, rows, media }: { room: number; fontScale: number; rows: 1 | 2; media: boolean }): RemoteFit {
  const keyHeight = keyHeightFor(fontScale);
  const fixed = keyHeight * rows + (rows - 1) * 8 + (media ? MEDIA_HEIGHT : 0);
  const gaps = media ? 3 : 2;
  const left = (gap: number) => Math.floor(room - fixed - gap * gaps);
  const gap = left(18) >= PAD.max ? 18 : 12;
  const pad = Math.max(PAD.min, Math.min(PAD.max, left(gap)));
  return { pad, gap, keyHeight, fits: left(gap) >= PAD.min };
}

/** D-pad at the left, the rest at the right: tablets and phones on their side (product.md §9.4). */
export const sideBySide = (width: number, height: number): boolean => width >= 600 && width > height;
