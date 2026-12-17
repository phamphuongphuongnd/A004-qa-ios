/** Choosing one of a few: chips, the two- or three-part switch, the sort word. 36 high to see, 48 to touch. */
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from './Icon';
import { useColors } from './theme';
import { HIT } from './tokens';
import { Label } from './Txt';

export interface Option<T extends string | number> {
  value: T;
  label: string;
}

export function Chip({ label, selected, onPress, icon, role = 'radio', testID }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; role?: 'radio' | 'button'; testID?: string }) {
  const c = useColors();
  const color = selected ? 'onInk' : 'ink';
  return (
    <Pressable testID={testID} accessibilityRole={role} accessibilityLabel={label} accessibilityState={role === 'button' ? undefined : { checked: !!selected }} onPress={onPress} style={({ pressed }) => [styles.hit, { opacity: pressed ? 0.7 : 1 }]}>
      <View style={[styles.chip, selected ? { backgroundColor: c.ink, borderColor: c.ink } : { backgroundColor: c.surface, borderColor: c.line }]}>
        {icon ? <Icon name={icon} size={18} color={color} /> : null}
        <Label color={color}>{label}</Label>
      </View>
    </Pressable>
  );
}

interface ChipsProps<T extends string | number> {
  items: readonly Option<T>[];
  value: T | null;
  onChange: (v: T) => void;
  /** Spoken name of the group. */
  label?: string;
  wrap?: boolean;
  style?: StyleProp<ViewStyle>;
}
/**
 * A row of chips to choose one. Slides sideways when they do not fit (320 dp, big text), so none is ever cut. `wrap`: on
 * several lines instead (brands of S-24, seconds of S-15).
 */
export function Chips<T extends string | number>({ items, value, onChange, label, wrap, style }: ChipsProps<T>) {
  const chips = items.map((it) => <Chip key={it.value} label={it.label} selected={it.value === value} onPress={() => onChange(it.value)} />);
  if (wrap) {
    return (
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.wrap, style]}>
        {chips}
      </View>
    );
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={label} keyboardShouldPersistTaps="handled" style={styles.row} contentContainerStyle={[styles.rowInside, style]}>
      {chips}
    </ScrollView>
  );
}

interface SegmentedProps<T extends string> {
  items: readonly Option<T>[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
  /** As wide as the screen (S-04). */
  full?: boolean;
  style?: StyleProp<ViewStyle>;
}
/** "All | Albums", "Small | Medium | Large". Slides when the words do not fit. */
export function Segmented<T extends string>({ items, value, onChange, label, full, style }: SegmentedProps<T>) {
  const c = useColors();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={label} style={[full ? styles.row : styles.shrink, style]} contentContainerStyle={full && styles.fullInside}>
      <View style={[styles.seg, full && styles.grow]}>
        <View style={[styles.segTrack, { backgroundColor: c.surface2 }]} />
        {items.map((it) => {
          const on = it.value === value;
          return (
            <Pressable key={it.value} accessibilityRole="radio" accessibilityLabel={it.label} accessibilityState={{ checked: on }} onPress={() => onChange(it.value)} style={({ pressed }) => [styles.segHit, { opacity: pressed ? 0.7 : 1 }]}>
              {/* key: see TabBar.tsx */}
              <View key={on ? 'on' : 'off'} style={[styles.segPart, on && { backgroundColor: c.segment, boxShadow: '0 1px 3px rgba(40,30,20,0.14)' }]}>
                <Label kind="caption" weight={600} color={on ? 'ink' : 'ink2'}>
                  {it.label}
                </Label>
              </View>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

/** "Newest ⌄": a word that opens a choice. `a11yLabel` says what it is about: "Sort: Newest". */
export function PickButton({ label, a11yLabel, onPress, testID }: { label: string; a11yLabel?: string; onPress?: () => void; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={a11yLabel ?? label} onPress={onPress} style={({ pressed }) => [styles.pick, { opacity: pressed ? 0.6 : 1 }]}>
      <Label color="ink2">{label}</Label>
      <Icon name="down" size={18} color="ink2" />
    </Pressable>
  );
}

/** The row under the chips of S-02: `left` = `<Segmented>`, `right` = `<PickButton>` and icon buttons. Two lines when needed. */
export function FilterRow({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.filters}>
      {left}
      <View style={styles.filtersRight}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  hit: { minHeight: HIT, minWidth: HIT, justifyContent: 'center' },
  chip: { minHeight: 36, borderRadius: 18, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 6, flexDirection: 'row', gap: 2, justifyContent: 'center', alignItems: 'center' },
  row: { flexGrow: 0 },
  shrink: { flexGrow: 0, flexShrink: 1 },
  rowInside: { gap: 6, paddingHorizontal: 16 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6 },
  fullInside: { minWidth: '100%', paddingHorizontal: 16 },
  grow: { flexGrow: 1 },
  seg: { flexDirection: 'row', paddingHorizontal: 3 },
  segTrack: { position: 'absolute', left: 0, right: 0, top: 6, bottom: 6, borderRadius: 18 },
  segHit: { minHeight: HIT, minWidth: HIT, justifyContent: 'center', flexGrow: 1 },
  segPart: { minHeight: 30, marginVertical: 9, borderRadius: 15, paddingHorizontal: 9, justifyContent: 'center', alignItems: 'center' },
  pick: { minHeight: HIT, minWidth: HIT, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center' },
  filters: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, paddingLeft: 16, paddingRight: 4 },
  filtersRight: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto' },
});
