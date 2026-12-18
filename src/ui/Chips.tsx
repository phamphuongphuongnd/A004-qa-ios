/** Choosing one of a few: chips, the two- or three-part switch, the sort word. 36 high to see, 48 to touch. */
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from './Icon';
import { useColors } from './theme';
import { HIT } from './tokens';
import { Label } from './Txt';

export interface Option<T extends string | number> {
  value: T;
  label: string;
}

export function Chip({ label, selected, onPress, icon, role = 'radio', testID, fill }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; role?: 'radio' | 'button'; testID?: string; fill?: boolean }) {
  const c = useColors();
  const color = selected ? 'onInk' : 'ink';
  return (
    <Pressable testID={testID} accessibilityRole={role} accessibilityLabel={label} accessibilityState={role === 'button' ? undefined : { checked: !!selected }} onPress={onPress} style={({ pressed }) => [styles.hit, fill && styles.hitFill, { opacity: pressed ? 0.7 : 1 }]}>
      <View style={[styles.chip, fill && styles.chipFill, selected ? { backgroundColor: c.ink, borderColor: c.ink } : { backgroundColor: c.surface, borderColor: c.line }]}>
        {icon ? <Icon name={icon} size={18} color={color} /> : null}
        <Label color={color}>{label}</Label>
      </View>
    </Pressable>
  );
}

/**
 * One row of equal chips (the mockup's S-15): up to 6, normal text, and room for each to be 48 wide to touch. Not measured
 * yet: it is tried, and the row wraps after the first layout when it does not fit.
 */
export const gridFits = (count: number, fontScale: number, room: number | null, longest = 0): boolean =>
  count > 0 && count <= 6 && longest <= 5 && fontScale <= 1.15 && (room === null || room / count >= HIT);

interface ChipsProps<T extends string | number> {
  items: readonly Option<T>[];
  value: T | null;
  onChange: (v: T) => void;
  /** Spoken name of the group. */
  label?: string;
  wrap?: boolean;
  /** A choice of another kind after the others ("Manual" after the seconds): under the row of equal columns, on its own. */
  last?: Option<T>;
  style?: StyleProp<ViewStyle>;
}
/**
 * A row of chips to choose one. Slides sideways when they do not fit (320 dp, big text), so none is ever cut. `wrap`: on
 * several lines instead (brands of S-24, seconds of S-15). Up to 6 SHORT chips (labels of 5 letters at most) that are
 * wrapped stand in ONE row of equal columns, as in the mockup, while every one is still 48 wide to touch (`gridFits`);
 * else they wrap.
 */
export function Chips<T extends string | number>({ items, value, onChange, label, wrap, last, style }: ChipsProps<T>) {
  const { fontScale } = useWindowDimensions();
  const [room, setRoom] = useState<number | null>(null);
  const flat = StyleSheet.flatten(style) as { paddingHorizontal?: number; paddingLeft?: number; paddingRight?: number } | undefined;
  const padding = flat ? (flat.paddingLeft ?? flat.paddingHorizontal ?? 0) + (flat.paddingRight ?? flat.paddingHorizontal ?? 0) : 0;
  const grid = !!wrap && gridFits(items.length, fontScale, room === null ? null : room - padding, Math.max(0, ...items.map((i) => i.label.length)));
  const chips = items.map((it) => <Chip key={it.value} fill={grid} label={it.label} selected={it.value === value} onPress={() => onChange(it.value)} />);
  const end = last ? <Chip key={last.value} label={last.label} selected={last.value === value} onPress={() => onChange(last.value)} /> : null;
  if (wrap) {
    return (
      <View onLayout={(e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.width || null)}>
        <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[grid ? (end ? null : styles.grid) : styles.wrap, style]}>
          {grid && end ? <View style={styles.grid}>{chips}</View> : chips}
          {grid && end ? <View style={styles.wrap}>{end}</View> : end}
        </View>
      </View>
    );
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={label} keyboardShouldPersistTaps="handled" style={styles.row} contentContainerStyle={[styles.rowInside, style]}>
      {chips}
      {end}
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
  grid: { flexDirection: 'row' },
  // The visual gap (6) is inside the touch frames, so the frames fill the row and none is under 48 wide.
  hitFill: { flexGrow: 1, flexBasis: 0, alignItems: 'stretch', paddingHorizontal: 3 },
  chipFill: { paddingHorizontal: 0 },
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
