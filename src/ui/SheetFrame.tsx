import type { ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sheetOverlayOnAndroid } from './sheetOptions';

/** Room kept above a tall sheet (never under the status bar / notch). */
export const SHEET_TOP_GAP = 16;

/** Height budget of the sheet drawn by `SheetFrame`: the window minus the status bar and a small gap. Pure, tested. */
export function sheetFrameMaxHeight(windowHeight: number, topInset: number): number {
  return Math.max(0, Math.round(windowHeight - topInset - SHEET_TOP_GAP));
}

/**
 * B-51 — body of an Android route sheet that is a transparent modal (see `sheetOverlayOnAndroid`): dim scrim over the
 * screen underneath (tap = `onBackdropPress`), the sheet anchored to the bottom with rounded top corners, at most the
 * window minus the status bar. Children are the usual sheet content (root `flexShrink: 1`, scroll `flexShrink: 1`) —
 * the keyboard's room still comes from their `KeyboardAvoid` (B-47). Anywhere else (iOS, a native formSheet) it draws
 * nothing of its own. `hasFields` must match the route's options in app/_layout.tsx.
 */
export function SheetFrame({ hasFields = false, onBackdropPress, dimStyle, style, children }: { hasFields?: boolean; onBackdropPress?: () => void; /** Colour of the scrim. */ dimStyle?: StyleProp<ViewStyle>; /** Colour, corners, greatest width. */ style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const { height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (!sheetOverlayOnAndroid(fontScale, hasFields)) return <>{children}</>;
  return (
    <View testID="sheet-frame" style={styles.fill}>
      <Pressable
        testID="sheet-scrim"
        style={[StyleSheet.absoluteFill, dimStyle]}
        onPress={onBackdropPress}
        accessible={false}
        importantForAccessibility="no"
      />
      <View
        testID="sheet-frame-body"
        style={[styles.body, style, { maxHeight: sheetFrameMaxHeight(height, insets.top) }]}
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  body: { width: '100%', overflow: 'hidden' },
});
