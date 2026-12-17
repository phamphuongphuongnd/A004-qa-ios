import type { ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, Spinner, type IconName } from './Icon';
import { useColors } from './theme';
import { showToast } from './toasts';
import { HIT, typeOf, type ColorName } from './tokens';
import { Label, slackPad } from './Txt';

export interface Blocked {
  disabled?: boolean;
  /** Why it cannot be used (product.md §5.0: a dead button always says why). Shown on tap, read by the screen reader. */
  why?: string;
}
/** A blocked button with a reason still takes the tap, to say the reason. */
function pressProps({ disabled, why }: Blocked, onPress: (() => void) | undefined, state?: object) {
  return {
    accessibilityRole: 'button' as const,
    // `undefined`, not false: a `disabled` prop that is not null replaces `accessibilityState.disabled`.
    disabled: (disabled && !why) || undefined,
    onPress: disabled ? () => void (why && showToast(why)) : onPress,
    accessibilityState: { disabled: !!disabled, ...state },
    accessibilityHint: disabled ? why : undefined,
  };
}

export type ButtonKind = 'primary' | 'secondary' | 'text' | 'danger' | 'soft' | 'plain';
const LOOK: Record<ButtonKind, { bg: ColorName; fg: ColorName }> = {
  primary: { bg: 'primary', fg: 'onPrimary' },
  secondary: { bg: 'surface2', fg: 'ink' },
  text: { bg: 'none', fg: 'accent' },
  danger: { bg: 'none', fg: 'error' },
  soft: { bg: 'accentSoft', fg: 'accent' },
  plain: { bg: 'surface', fg: 'ink' },
};
const SIZES = {
  lg: { minHeight: 72, borderRadius: 24, paddingHorizontal: 20, icon: 24 },
  md: { minHeight: 52, borderRadius: 26, paddingHorizontal: 18, icon: 20 },
  sm: { minHeight: 40, borderRadius: 20, paddingHorizontal: 12, icon: 18 },
} as const;

export interface ButtonProps extends Blocked {
  label: string;
  onPress?: () => void;
  /**
   * primary = the one main button of a screen · secondary · text · danger = red words ("Stop casting") · soft = green on
   * light green ("Reconnect") · plain = on a tinted card ("Disconnect", "Remove").
   */
  kind?: ButtonKind;
  /** md 52 high · sm 40 to see, 48 to touch · lg = "Yes" / "No" of S-22. */
  size?: keyof typeof SIZES;
  icon?: IconName;
  /** Work in progress: a spinner in place of the icon, taps ignored. Change `label` too: "Connecting…". */
  busy?: boolean;
  /** As wide as its parent. */
  full?: boolean;
  /** Spoken, when the label alone is not enough: "Remove Beach day.mp4". */
  a11yLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Grows with the text; the label goes on two lines rather than being cut. */
export function Button({ label, onPress, kind = 'primary', size = 'md', icon, busy, full, a11yLabel, style, testID, ...blocked }: ButtonProps) {
  const c = useColors();
  const { bg, fg } = LOOK[kind];
  const { icon: iconSize, ...box } = SIZES[size];
  const words = size === 'sm' ? 'label' : 'button';
  // `Label` keeps empty room beside the words: the icon moves into it, 8 from the first letter.
  const beside = { marginRight: 8 - slackPad(label, typeOf(words).fontSize, useWindowDimensions().fontScale) / 2 };
  return (
    <Pressable
      testID={testID}
      accessibilityLabel={a11yLabel ?? label}
      {...pressProps(blocked, busy ? undefined : onPress, { busy: !!busy })}
      style={({ pressed }) => [styles.hit, full && styles.full, { opacity: blocked.disabled ? 0.45 : pressed ? 0.75 : 1 }, style]}
    >
      <View style={[styles.pill, box, bg === 'none' && size !== 'md' && styles.tight, { backgroundColor: c[bg] }]}>
        {busy || icon ? <View style={beside}>{busy ? <Spinner size={iconSize} color={fg} /> : icon ? <Icon name={icon} size={iconSize} color={fg} width={2} /> : null}</View> : null}
        <Label kind={words} color={fg}>
          {label}
        </Label>
      </View>
    </Pressable>
  );
}

export interface IconButtonProps extends Blocked, Pick<PressableProps, 'onPressIn' | 'onPressOut' | 'onLongPress'> {
  icon: IconName;
  /** Spoken name. Always the action: "Pause", not "Playing". */
  label: string;
  onPress?: () => void;
  /** Of the icon. */
  size?: number;
  /** The round frame, 48 at least: 76 for the big Play of S-12 (`bg="ink" color="onInk"`). */
  box?: number;
  color?: ColorName;
  bg?: ColorName;
  /** Shuffle, repeat, favorite: on or off, also spoken. `dot` draws the little dot of "Repeat" under it. */
  on?: boolean;
  dot?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function IconButton({ icon, label, onPress, size = 24, box = HIT, color, bg = 'none', on, dot, disabled, why, style, testID, ...press }: IconButtonProps) {
  const c = useColors();
  const frame = Math.max(HIT, box);
  const paint = color ?? (on ? 'accent' : 'ink');
  return (
    <Pressable
      testID={testID}
      accessibilityLabel={label}
      {...press}
      {...pressProps({ disabled, why }, onPress, on === undefined ? undefined : { selected: on })}
      style={({ pressed }) => [styles.center, { width: frame, height: frame, borderRadius: frame / 2, backgroundColor: c[bg], opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }, style]}
    >
      <Icon name={icon} size={size} color={paint} />
      {dot && on ? <View style={[styles.dot, { backgroundColor: c[paint] }]} /> : null}
    </Pressable>
  );
}

/** Wide enough for "Touchpad" at this text size: with big text two stand beside each other, not four with broken words. */
const toolWidth = (fontScale: number) => (fontScale > 1.15 ? Math.min(140, Math.round(66 * fontScale)) : 72);

export interface ToolButtonProps extends Blocked {
  icon: IconName;
  label: string;
  onPress?: () => void;
  on?: boolean;
  /** Icon on a light plate: the top row of the remote (S-23). */
  plate?: boolean;
  testID?: string;
}

/** Icon over a word, in a row of equals: "Queue · Subtitles · Sleep timer" (S-12, S-16, S-23). Put them in a `<ToolRow>`. */
export function ToolButton({ icon, label, onPress, on, plate, disabled, why, testID }: ToolButtonProps) {
  const c = useColors();
  const { fontScale } = useWindowDimensions();
  const color: ColorName = on ? 'accent' : 'ink';
  return (
    <Pressable
      testID={testID}
      accessibilityLabel={label}
      {...pressProps({ disabled, why }, onPress, on === undefined ? undefined : { selected: on })}
      style={({ pressed }) => [styles.tool, { flexBasis: toolWidth(fontScale), opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}
    >
      {/* key: see TabBar.tsx */}
      <View key={on ? 'on' : 'off'} style={[styles.center, plate ? styles.plate : styles.toolIcon, { backgroundColor: on ? c.accentSoft : plate ? c.surface2 : c.none }]}>
        <Icon name={icon} size={22} color={color} />
      </View>
      <Label kind="micro" color={color}>
        {label}
      </Label>
    </Pressable>
  );
}

/** Goes on a second line when the words are too big for one; the words all start at the same height. */
export function ToolRow({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.tools, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  hit: { minHeight: HIT, minWidth: HIT, justifyContent: 'center', flexShrink: 1 },
  full: { alignSelf: 'stretch' },
  pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 6 },
  tight: { paddingHorizontal: 6 },
  center: { alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', bottom: 6, width: 4, height: 4, borderRadius: 2 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around', rowGap: 8 },
  tool: { flexGrow: 1, flexShrink: 1, minWidth: HIT, minHeight: 60, alignItems: 'center', gap: 5 },
  toolIcon: { width: 52, height: 36, borderRadius: 18 },
  plate: { width: 48, height: 40, borderRadius: 14 },
});
