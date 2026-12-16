/**
 * Layout rules of the shared dialogs and sheets (B-106, iOS AX3 on iPhone SE: a ConfirmDialog grew taller than the
 * screen and "Not now" ended up off screen — the app was stuck behind it on every start). Pure, unit-tested.
 *
 * - The dialog card is never taller than the window minus the safe areas and a 16 margin top + bottom.
 * - Title + body (+ extra content) scroll inside the card; the button row is outside the scroll, always visible.
 * - Buttons stack one per row from 130 % text or when two do not fit beside each other.
 * - Titles and button labels stop growing at ×2 (body text keeps the full size and scrolls).
 */
import { atLeastScale } from './layout';

export const DIALOG_MARGIN = 16;
/** The card's own padding, and the space beside it. */
export const DIALOG_PAD = 24;
export const DIALOG_WIDTH = 400;
/** Two word buttons side by side ("Cancel" + "Cast anyway"): what they need together. */
const TWO_BUTTONS = 190;
export const DIALOG_TITLE_MAX_SCALE = 2;
export const DIALOG_BUTTON_MAX_SCALE = 2;

export interface Insets {
  top: number;
  bottom: number;
}

/** Tallest a dialog card may be in this window. */
export function dialogMaxHeight(windowHeight: number, insets: Insets): number {
  return Math.max(160, windowHeight - insets.top - insets.bottom - DIALOG_MARGIN * 2);
}

/** Buttons one per row (safe action first) instead of side by side. */
export function dialogButtonsStacked(fontScale: number, windowWidth: number): boolean {
  const inside = Math.min(windowWidth - DIALOG_PAD * 2, DIALOG_WIDTH) - DIALOG_PAD * 2;
  return atLeastScale(fontScale, 1.3) || inside < TWO_BUTTONS;
}
