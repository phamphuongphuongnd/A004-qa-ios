/**
 * Layout rules that depend on the window and on the text size. Pure, so tests can check them; pick a layout from
 * (width, fontScale), never from how long a text happens to be.
 */
import { useWindowDimensions } from 'react-native';

/** Android reports 1.3 as 1.2999999 (A008 B-69, A007 B-151): compare with a small tolerance. */
export const atLeastScale = (fontScale: number, min: number) => fontScale >= min - 0.005;

/** From here things that sit side by side go under each other (dialog buttons, the TV button of a tab's header). */
export const STACK_FONT_SCALE = 1.3;
export const stackRows = (fontScale: number) => atLeastScale(fontScale, STACK_FONT_SCALE);

/** Tablets, and phones on their side when they are big: tabs at the left, S-12 in two columns, more columns in grids. */
export const WIDE_MIN = 840;
/** product.md §5.0: from 600 dp a grid gets more columns. */
export const MEDIUM_MIN = 600;

/**
 * Columns of a photo grid in `width` dp (the grid's own width). 3 on every phone, 2 from 160 % text:
 * badges and touch targets grow, then one per ~165 dp.
 */
export function photoColumns(width: number, fontScale: number): number {
  if (width >= MEDIUM_MIN) return Math.max(4, Math.round(width / 165));
  return atLeastScale(fontScale, 1.6) ? 2 : 3;
}

/** Columns of cards with a name under them (videos, albums, playlists): 2 on phones, 1 when a name would be one word long. */
export function cardColumns(width: number, fontScale: number): number {
  if (width >= MEDIUM_MIN) return Math.max(3, Math.round(width / 240));
  return atLeastScale(fontScale, 1.6) && width < 400 ? 1 : 2;
}

/** The size of one cell, so that tiles are square and end exactly at the edge. */
export const cellWidth = (width: number, columns: number, gap: number) => Math.floor((width - gap * (columns - 1)) / columns);

/** Width, text scale and the switches made from them, for the current window. */
export function useLayoutInfo() {
  const { width, height, fontScale } = useWindowDimensions();
  return { width, height, fontScale, medium: width >= MEDIUM_MIN, wide: width >= WIDE_MIN, stacked: stackRows(fontScale) };
}
