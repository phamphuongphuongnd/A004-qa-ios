/**
 * Native sheet routes (`presentation: 'formSheet'` in app/_layout.tsx) — B-107 / B-108 (iOS AX3, iPhone SE): with
 * `sheetAllowedDetents: 'fitToContents'` a sheet taller than the screen is clamped by the system but its content is
 * not, so Save / Done / Manage shops ended up under the screen edge (same as A008 B-48). Pure, unit-tested.
 *
 * From 130 % text the sheet opens at full height (one fixed detent) so its content gets a known height and the
 * scroll view inside shrinks to it; below that it keeps fitting its content (the mockup's short sheets).
 */
import { atLeastScale } from './layout';
import { IS_ANDROID } from './platform';

/** From this text scale the sheet routes open full height. */
export const SHEET_FULL_FONT_SCALE = 1.3;

export type SheetRouteOptions =
  | { presentation: 'formSheet'; sheetAllowedDetents: 'fitToContents' }
  | { presentation: 'formSheet'; sheetAllowedDetents: number[]; sheetGrabberVisible: boolean }
  | { presentation: 'transparentModal'; animation: 'fade_from_bottom'; contentStyle: { backgroundColor: 'transparent' } };

/**
 * B-51: on Android a route sheet that would be full height (fields, B-47, or from 130 % text) is NOT a native formSheet:
 * a fixed full-height detent drew the sheet's content glued to the top edge with an empty cream area under it and no
 * dim. It is a transparent modal route instead — `SheetFrame` draws the dim scrim and the bottom-anchored, rounded
 * sheet (the same look as S-05 / S-19 / Variation); the keyboard is still handled by `KeyboardAvoid` (B-47).
 */
export function sheetOverlayOnAndroid(fontScale: number, hasFields: boolean): boolean {
  return IS_ANDROID && (hasFields || atLeastScale(fontScale, SHEET_FULL_FONT_SCALE));
}

/**
 * `hasFields` (B-47): a sheet with text fields opens full height on Android. A fit-to-contents native sheet has to grow
 * when the keyboard pushes its fields up, and Android's does that unreliably (moved to the wrong height, or closed
 * itself, when the keypad changed between a number pad and a text keyboard); a fixed full-height sheet only shrinks its
 * scroll area. iOS is unchanged.
 */
export function sheetRouteOptions(fontScale: number, hasFields = false): SheetRouteOptions {
  if (sheetOverlayOnAndroid(fontScale, hasFields)) {
    return { presentation: 'transparentModal', animation: 'fade_from_bottom', contentStyle: { backgroundColor: 'transparent' } };
  }
  return atLeastScale(fontScale, SHEET_FULL_FONT_SCALE)
    ? { presentation: 'formSheet', sheetAllowedDetents: [1.0], sheetGrabberVisible: true }
    : { presentation: 'formSheet', sheetAllowedDetents: 'fitToContents' };
}
