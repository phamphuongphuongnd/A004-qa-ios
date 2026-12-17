/** The four tabs: along the bottom, or down the left side on a tablet. The mini-player belongs to `<Screen>`. */
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from './Icon';
import { useLayoutInfo } from './layout';
import { TABS, tabBarState, type TabBarProps, type TabRoute } from './navigation';
import { useColors } from './theme';
import { TAB_BAR } from './tokens';
import { Txt } from './Txt';

const ICONS: Record<TabRoute, IconName> = { index: 'library', saved: 'saved', remote: 'remote', settings: 'settings' };
const RAIL = 88;

/**
 * Size of the labels (pattern: A009 `tabLabel.ts`, B-08, B-30): they follow the phone's text size up to × 1.3, all four alike,
 * and are never cut. 0.6 em = the widest letter average of our four words.
 */
export function tabLabelSize(tabWidth: number, fontScale: number, labels: readonly string[]): number {
  const longest = Math.max(...labels.map((l) => l.length));
  const fits = (tabWidth - 6) / (longest * 0.6);
  return Math.max(10, Math.min(12 * Math.min(Math.max(fontScale, 1), 1.3), Math.floor(fits * 10) / 10));
}

/** The bar itself, from plain values: pages that keep the tabs (`<Screen under>`), qa gallery. */
export function TabBarView({ active, onPress, rail }: { active: TabRoute; onPress: (route: TabRoute) => void; rail?: boolean }) {
  const c = useColors();
  const { width, fontScale } = useLayoutInfo();
  const insets = useSafeAreaInsets();
  const each = rail ? RAIL : (width - insets.left - insets.right) / TABS.length;
  const fontSize = tabLabelSize(each, fontScale, TABS.map((x) => x.label()));
  return (
    <View
      accessibilityRole="tablist"
      style={[
        { backgroundColor: c.bg, borderColor: c.line },
        rail ? [styles.rail, { width: RAIL + insets.left, paddingLeft: insets.left, paddingTop: insets.top + 16 }] : [styles.bar, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }],
      ]}
    >
      {TABS.map(({ route, label }) => {
        const on = route === active;
        return (
          <Pressable key={route} testID={`tab-${route}`} accessibilityRole="tab" accessibilityLabel={label()} accessibilityState={{ selected: on }} onPress={() => onPress(route)} style={({ pressed }) => [rail ? styles.railTab : styles.tab, { opacity: pressed ? 0.6 : 1 }]}>
            {/* key: Android draws square corners when a background comes to a view that had none. */}
            <View key={on ? 'on' : 'off'} style={[styles.pill, { backgroundColor: on ? c.accentSoft : c.none }]}>
              <Icon name={ICONS[route]} size={22} color={on ? 'accent' : 'ink2'} width={on ? 2 : 1.75} />
            </View>
            <Txt kind="micro" allowFontScaling={false} lines={1} color={on ? 'ink' : 'ink2'} style={{ fontSize, lineHeight: Math.round(fontSize * 1.34) }}>
              {label()}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** `<Tabs tabBar={(props) => <TabBar {...props} />}>`. Gone while several items are being chosen; the rail of a tablet stays. */
export function TabBar(props: TabBarProps) {
  const { wide } = useLayoutInfo();
  const { active, hidden, go } = tabBarState(props);
  return hidden && !wide ? null : <TabBarView rail={wide} active={active} onPress={go} />;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: 1 },
  tab: { flex: 1, height: TAB_BAR - 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
  pill: { width: 56, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  rail: { alignItems: 'center', gap: 12, borderRightWidth: 1 },
  railTab: { width: RAIL, minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 4 },
});
