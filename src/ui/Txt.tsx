import type { ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View, type StyleProp, type TextProps, type TextStyle } from 'react-native';

import { IS_ANDROID } from './platform';
import { family, useColors } from './theme';
import { typeOf, type ColorName, type TextKind, type Weight } from './tokens';

export interface TxtProps extends Omit<TextProps, 'style'> {
  kind?: TextKind;
  color?: ColorName;
  /** Only to differ from the kind: a row's title is `body` at 600. */
  weight?: Weight;
  center?: boolean;
  /** Cut with "…" after this many lines. Leave it out when the words matter. */
  lines?: number;
  /** A heading for the screen reader. Titles are one by themselves. */
  heading?: boolean;
  /** Figures of equal width, for times that run. */
  nums?: boolean;
  style?: StyleProp<TextStyle>;
  children?: ReactNode;
}

const TITLES: readonly TextKind[] = ['display', 'question', 'titleLg', 'title'];

/**
 * From Android 14 big text is not scaled evenly: at 200 % a size of 22 grows 1.6 times, a line of 29 only 1.3 times. The
 * line is then lower than the font and Android cuts both ends of the letters (S-12, the tail of "g"). From this text
 * scale the line is left to the font itself, which is always high enough. lineHeight.test.ts has the system's table.
 */
export const OWN_LINE_SCALE = 1.25;
const OWN_LINE = { lineHeight: undefined };

/** All text of the app: `<Txt kind="caption" color="ink2">148 photos</Txt>`. Grows with the phone's text size. */
export function Txt({ kind = 'body', color = 'ink', weight, center, lines, heading = TITLES.includes(kind), nums, style, children, ...rest }: TxtProps) {
  const c = useColors();
  const { maxScale, weight: own, ...look } = typeOf(kind);
  const big = useWindowDimensions().fontScale >= OWN_LINE_SCALE;
  const scales = rest.allowFontScaling !== false && rest.maxFontSizeMultiplier !== 1;
  return (
    <Text
      accessibilityRole={heading ? 'header' : undefined}
      numberOfLines={lines}
      maxFontSizeMultiplier={maxScale}
      {...rest}
      style={[look, { fontFamily: family(weight ?? own), color: c[color] }, center && styles.center, nums && styles.nums, style, IS_ANDROID && big && scales && OWN_LINE]}
    >
      {children}
    </Text>
  );
}

/** Extra width (dp) for a label: ~12 % of its estimated width (≈ 0.5 em a letter), at the drawn text size. */
export const slackPad = (label: string, fontSize: number, fontScale: number): number => Math.ceil(label.length * fontSize * Math.max(1, Math.min(fontScale, 2)) * 0.12);

/**
 * The words of a button or chip. Android draws some labels wider than it measured them (Samsung "bold text"): "Add photo"
 * showed "Add" (A001 B-80 / B-81 / B-85). So the room is made up front: an invisible copy with extra width makes the box,
 * the visible one is drawn over it. `pad / 2` of empty room sits on each side.
 */
export function Label({ children, kind = 'label', style, ...rest }: Omit<TxtProps, 'children' | 'lines'> & { children: string }) {
  const { fontSize } = typeOf(kind);
  const side = slackPad(children, fontSize, useWindowDimensions().fontScale) / 2;
  return (
    <View style={styles.box}>
      <Txt {...rest} kind={kind} heading={false} accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.center, style, styles.hidden, { paddingHorizontal: side }]}>
        {children}
      </Txt>
      <Txt {...rest} kind={kind} heading={false} style={[styles.center, style, StyleSheet.absoluteFill, { paddingHorizontal: side }]}>
        {children}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  nums: { fontVariant: ['tabular-nums'] },
  box: { flexShrink: 1, minWidth: 0 },
  hidden: { opacity: 0 },
});
