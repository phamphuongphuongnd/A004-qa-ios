import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { t } from '@/i18n';

import { IconButton } from './Button';
import { Icon, type IconName } from './Icon';
import { stackRows } from './layout';
import { family, useColors } from './theme';
import { HIT, RADIUS, SHADOW } from './tokens';
import { Label, Txt } from './Txt';

const useStacked = () => stackRows(useWindowDimensions().fontScale);

// ---------------------------------------------------------------- headings and groups

/** "December 2026", "Media servers", "Photos … See all". `right` = `<Button size="sm" kind="text">` or an icon button. */
export function SectionTitle({ title, sub, right, style }: { title: string; sub?: string; right?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.section, style]}>
      <View style={styles.sectionTexts}>
        <Txt weight={600} heading>
          {title}
        </Txt>
        {sub ? (
          <Txt kind="caption" color="ink2">
            {sub}
          </Txt>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** Small capitals over a group: "CASTING", "YOUR TVS". Write `title` in normal case. */
export function Overline({ title, right, style }: { title: string; right?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.over, style]}>
      <Txt kind="micro" weight={700} color="ink2" heading accessibilityLabel={title} style={styles.overText}>
        {title}
      </Txt>
      {right}
    </View>
  );
}

/** White card with rows; draws the hairlines between them. `inset` = where the words start: 78 with a 48 well, 58 with a 32 one. */
export function Group({ children, inset = 16, style }: { children: ReactNode; inset?: number; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <View style={[styles.group, { backgroundColor: c.surface, borderColor: c.line, boxShadow: SHADOW.card }, style]}>
      {Children.toArray(children).map((row, i) => (
        <Fragment key={i}>
          {i ? <View style={{ height: 1, marginLeft: inset, backgroundColor: c.line }} /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.divider, { backgroundColor: useColors().line }, style]} />;
}

const WELL = { plain: ['surface2', 'ink2'], accent: ['accentSoft', 'accent'], solid: ['primary', 'onPrimary'], error: ['errorSoft', 'error'] } as const;
/** Square with an icon where a row has no picture. 48 in lists, 32 in settings. `accent`: "+ Add network folder". */
export function IconWell({ icon, size = 48, tone = 'plain' }: { icon: IconName; size?: 32 | 48; tone?: keyof typeof WELL }) {
  const [bg, fg] = WELL[tone];
  return (
    <View style={[styles.center, { width: size, height: size, borderRadius: RADIUS.thumb, backgroundColor: useColors()[bg] }]}>
      <Icon name={icon} size={size === 32 ? 18 : 24} color={size === 32 && tone === 'plain' ? 'ink' : fg} />
    </View>
  );
}

// ---------------------------------------------------------------- rows

export interface RowProps {
  /** `<Thumb>`, `<IconWell>`, `<Cover>`. */
  lead?: ReactNode;
  title: string;
  /** S-06: the same words in pieces, the found ones bold (`boldParts`). The screen reader says `title`. */
  titleParts?: readonly { text: string; hit: boolean }[];
  /** The line under it. A node for `<Status>`; then give `a11yExtra` its words. */
  sub?: ReactNode;
  /** Beside the row's own tap area, so the screen reader reaches each alone: `<MoreButton>`, `<Beta>`, a small button. */
  right?: ReactNode;
  /** "›": opens a page. */
  chevron?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  /** Playing now: name in green, with the wave. */
  active?: boolean;
  /** Greyed: missing file, server off, protected track. Still tappable, to say why. */
  dim?: boolean;
  /** "+ New playlist", "Add network folder": green words. */
  action?: boolean;
  /** Said after title and sub: "Favorite", "Might not play". */
  a11yExtra?: string;
  minHeight?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** The list row of the app. One line each at normal text size, two from 130 % so big text is not cut to one word. */
export function Row({ lead, title, titleParts, sub, right, chevron, onPress, onLongPress, active, dim, action, a11yExtra, minHeight = 64, style, testID }: RowProps) {
  const lines = useStacked() ? 2 : 1;
  const words = typeof sub === 'string';
  const spoken = [title, words && sub, a11yExtra].filter(Boolean).join(', ');
  const body = (
    <>
      {lead ? <View style={dim && styles.dim}>{lead}</View> : null}
      <View style={styles.texts}>
        <View style={styles.titleLine}>
          {active ? <Icon name="wave" size={16} color="accent" width={2} /> : null}
          <Txt weight={titleParts ? 500 : 600} lines={lines} color={active || action ? 'accent' : dim ? 'ink3' : 'ink'} style={styles.shrink}>
            {titleParts
              ? titleParts.map((p, i) =>
                  p.hit ? (
                    <Text key={i} style={{ fontFamily: family(700) }}>
                      {p.text}
                    </Text>
                  ) : (
                    p.text
                  ),
                )
              : title}
          </Txt>
        </View>
        {words && sub ? (
          <Txt kind="caption" color="ink2" lines={lines}>
            {sub}
          </Txt>
        ) : (
          sub
        )}
      </View>
      {chevron ? <Icon name="right" size={20} color="ink3" /> : null}
    </>
  );
  const inside = [styles.main, { minHeight }, (chevron || !right) && styles.mainEnd];
  return (
    <View style={[styles.row, style]}>
      {onPress || onLongPress ? (
        <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={spoken} accessibilityState={active ? { selected: true } : undefined} onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [inside, { opacity: pressed ? 0.6 : 1 }]}>
          {body}
        </Pressable>
      ) : (
        <View testID={testID} accessible accessibilityLabel={spoken} style={inside}>
          {body}
        </View>
      )}
      {right}
    </View>
  );
}

/** "⋮" at the end of a row or card: opens its menu. */
export function MoreButton({ name, onPress }: { name: string; onPress: () => void }) {
  return <IconButton icon="moreV" size={20} color="ink2" label={t('a11y.moreFor', { name })} onPress={onPress} />;
}

/** S-26: small icon, words, value, "›". With big text the value goes under the words. */
export function SettingRow({ icon, title, sub, value, onPress, testID }: { icon?: IconName; title: string; sub?: string; value?: string; onPress: () => void; testID?: string }) {
  const stacked = useStacked();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={[title, value, sub].filter(Boolean).join(', ')} onPress={onPress} style={({ pressed }) => [styles.setting, { opacity: pressed ? 0.6 : 1 }]}>
      {icon ? <IconWell icon={icon} size={32} /> : null}
      <View style={styles.texts}>
        <Txt>{title}</Txt>
        {stacked && value ? <Txt color="ink2">{value}</Txt> : null}
        {sub ? (
          <Txt kind="caption" color="ink2">
            {sub}
          </Txt>
        ) : null}
      </View>
      {!stacked && value ? (
        <Txt kind="label" weight={500} color="ink2">
          {value}
        </Txt>
      ) : null}
      <Icon name="right" size={18} color="ink3" />
    </Pressable>
  );
}

export interface SwitchRowProps {
  icon?: IconName;
  title: string;
  sub?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}
/** On / off. The whole row is the switch. */
export function SwitchRow({ icon, title, sub, value, onChange, disabled, style, testID }: SwitchRowProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={sub ? `${title}, ${sub}` : title}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.setting, { opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }, style]}
    >
      {icon ? <IconWell icon={icon} size={32} /> : null}
      <View style={styles.texts}>
        <Txt>{title}</Txt>
        {sub ? (
          <Txt kind="caption" color="ink2">
            {sub}
          </Txt>
        ) : null}
      </View>
      <Toggle on={value} />
    </Pressable>
  );
}

/** Only the drawing. In screens: `<SwitchRow>`. */
export function Toggle({ on }: { on: boolean }) {
  const c = useColors();
  return (
    <View style={[styles.toggle, { backgroundColor: on ? c.primary : c.control }]}>
      <View style={[styles.knob, on && styles.knobOn, { backgroundColor: c.onPrimary }]} />
    </View>
  );
}

export interface OptionRowProps {
  label: string;
  sub?: string;
  icon?: IconName;
  /** One of a group: chosen or not. Leave it out for an action of a menu. */
  selected?: boolean;
  /** How a choice is drawn: ✓ at the end (S-14), a round mark in front (S-17), a square one that stands alone (S-18). */
  mark?: 'check' | 'radio' | 'box';
  /** Deletes something: red. */
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}

/** A line of a sheet: an action of a menu, or a choice. */
export function OptionRow({ label, sub, icon, selected, mark = 'check', danger, disabled, onPress, testID }: OptionRowProps) {
  const c = useColors();
  const choice = selected !== undefined;
  return (
    <Pressable
      testID={testID}
      accessibilityRole={!choice ? 'button' : mark === 'box' ? 'checkbox' : 'radio'}
      accessibilityLabel={sub ? `${label}, ${sub}` : label}
      accessibilityState={{ disabled: !!disabled, ...(choice ? { checked: selected } : null) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.option, { opacity: disabled ? 0.45 : pressed ? 0.6 : 1 }]}
    >
      {icon ? <Icon name={icon} size={22} color={danger ? 'error' : 'ink2'} /> : null}
      {choice && mark !== 'check' ? (
        <View key={selected ? 'on' : 'off'} style={[styles.mark, mark === 'box' && styles.box, { borderColor: selected ? c.primary : c.control, backgroundColor: selected && mark === 'box' ? c.primary : c.none }]}>
          {!selected ? null : mark === 'box' ? <Icon name="check" size={14} color="onPrimary" width={3} /> : <View style={[styles.radioDot, { backgroundColor: c.primary }]} />}
        </View>
      ) : null}
      <View style={styles.texts}>
        <Txt weight={selected ? 600 : 500} color={danger ? 'error' : 'ink'}>
          {label}
        </Txt>
        {sub ? (
          <Txt kind="caption" color="ink2">
            {sub}
          </Txt>
        ) : null}
      </View>
      {selected && mark === 'check' ? <Icon name="check" size={22} color="accent" width={2.25} /> : null}
    </Pressable>
  );
}

/** "Timing  −  +0.5 s  +" (S-17). The two labels are also drawn under the buttons: "Earlier", "Later". */
export function StepperRow({ title, value, lessLabel, moreLabel, onLess, onMore }: { title: string; value: string; lessLabel: string; moreLabel: string; onLess: () => void; onMore: () => void }) {
  const c = useColors();
  const side = (icon: IconName, label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}: ${label}`} onPress={onPress} style={({ pressed }) => [styles.step, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.center, styles.stepDisc, { backgroundColor: c.surface2 }]}>
        <Icon name={icon} size={20} />
      </View>
      <Label kind="micro" weight={500} color="ink2">
        {label}
      </Label>
    </Pressable>
  );
  return (
    <View style={styles.stepper}>
      <Txt style={[styles.stepTitle, useStacked() && styles.stepAlone]}>{title}</Txt>
      {side('minus', lessLabel, onLess)}
      <Txt weight={600} nums center accessibilityLiveRegion="polite" style={styles.stepValue}>
        {value}
      </Txt>
      {side('plus', moreLabel, onMore)}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  shrink: { flexShrink: 1 },
  section: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 16, paddingRight: 8 },
  sectionTexts: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 },
  over: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 8 },
  overText: { letterSpacing: 0.6, textTransform: 'uppercase', flexShrink: 1 },
  group: { borderRadius: RADIUS.card, borderWidth: 1, marginHorizontal: 16, overflow: 'hidden' },
  divider: { height: 1, marginHorizontal: 24, marginVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: 4 },
  main: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 16, paddingVertical: 8 },
  mainEnd: { paddingRight: 12 },
  texts: { flex: 1, minWidth: 0 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dim: { opacity: 0.5 },
  setting: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 53, paddingHorizontal: 14, paddingVertical: 8 },
  toggle: { width: 48, height: 28, borderRadius: 14 },
  knob: { position: 'absolute', left: 3, top: 3, width: 22, height: 22, borderRadius: 11, boxShadow: '0 1px 3px rgba(0,0,0,0.2)' },
  knobOn: { left: 23 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52, paddingHorizontal: 24, paddingVertical: 6 },
  mark: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  box: { borderRadius: 6 },
  radioDot: { width: 12, height: 12, borderRadius: 6 },
  stepper: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'flex-end', columnGap: 4, paddingLeft: 24, paddingRight: 12 },
  stepTitle: { flexGrow: 1, paddingTop: 9 },
  stepAlone: { width: '100%', paddingBottom: 4 },
  step: { minWidth: 56, minHeight: HIT, alignItems: 'center', gap: 2 },
  stepValue: { minWidth: 64, paddingTop: 9 },
  stepDisc: { width: 40, height: 40, borderRadius: 20 },
});
