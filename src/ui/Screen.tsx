/** Frame of a screen: background, safe areas, header, scrolling, what stands at the bottom. */
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '@/i18n';

import { Button, IconButton, ToolButton, type ToolButtonProps } from './Button';
import type { IconName } from './Icon';
import { KeyboardAvoid, KeyboardScrollView, useAvoidedOverlap } from './keyboardAvoid';
import { atLeastScale, useLayoutInfo } from './layout';
import { MiniPlayer, useMiniSpace } from './MiniPlayer';
import { goBack, goToTab, type TabRoute } from './navigation';
import { TabBarView } from './TabBar';
import { useColors } from './theme';
import { useToastFloor, useToastFloorOf } from './toasts';
import { CONTENT_MAX, HIT, TAB_BAR } from './tokens';
import { TvButton } from './TvButton';
import { Txt } from './Txt';

export interface ScreenProps {
  /** `<TabHeader>` or `<TopBar>`, and what must not scroll away (chips). */
  header?: ReactNode;
  children?: ReactNode;
  /** The content scrolls, and a focused field stays above the keyboard. Leave it out for a list: it scrolls by itself. */
  scroll?: boolean;
  /** Buttons at the bottom edge, `<Footer>` or `<SelectionBar>`, in place of mini-player and tabs. */
  footer?: ReactNode;
  /** One of the four tabs: with the mini-player. */
  tab?: boolean;
  /** A page that keeps the tabs (product.md §4.1 "còn tab"): which one is lit. With the mini-player too. */
  under?: TabRoute;
  /** Lists of rows, forms and texts: not wider than 640 dp on a tablet, in the middle. Not for grids, S-12 and S-23. */
  narrow?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/** `<Screen tab header={<TabHeader title="Library" />}>…</Screen>` */
export function Screen({ header, children, scroll, footer, tab, under, narrow, contentStyle, testID }: ScreenProps) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { wide } = useLayoutInfo();
  const mini = (!!tab || !!under) && !footer;
  const bar = mini && !wide;
  const space = useBottomSpace(mini ? 'tabs' : footer ? 'footer' : 'page');
  const limit = narrow && styles.narrow;
  return (
    <KeyboardAvoid testID={testID} keyboardGap={0} style={[styles.fill, { backgroundColor: c.bg, paddingTop: insets.top, paddingLeft: tab && wide ? 0 : insets.left, paddingRight: insets.right }]}>
      {header}
      <View style={styles.fill}>
        {scroll ? (
          <KeyboardScrollView style={styles.fill} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.grow, { paddingBottom: space }, limit, contentStyle]}>
            {children}
          </KeyboardScrollView>
        ) : (
          <View style={[styles.fill, limit, contentStyle]}>{children}</View>
        )}
        {mini ? <MiniPlayer /> : null}
      </View>
      {footer ? <Bottom>{footer}</Bottom> : <Floor bar={bar} mini={mini} />}
      {under && bar ? <TabBarView active={under} onPress={goToTab} /> : null}
    </KeyboardAvoid>
  );
}

/**
 * For a list that scrolls by itself: `contentContainerStyle={{ paddingBottom: useBottomSpace('tabs') }}`, so its last row
 * comes above the mini-player. `page` = a screen without tabs, `footer` = one with buttons at the bottom.
 */
export function useBottomSpace(where: 'tabs' | 'page' | 'footer' = 'tabs'): number {
  const mini = useMiniSpace();
  const { wide } = useLayoutInfo();
  const { bottom } = useSafeAreaInsets();
  if (where === 'footer') return 16;
  return where === 'page' ? bottom + 24 : 16 + mini + (wide ? bottom : 0);
}

/** Toasts stay above what stands at the bottom. */
function Floor({ bar, mini }: { bar: boolean; mini: boolean }) {
  const { bottom } = useSafeAreaInsets();
  const space = useMiniSpace();
  useToastFloorOf((bar ? TAB_BAR : 0) + bottom + (mini ? space : 0));
  return null;
}

function Bottom({ children }: { children: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const keyboard = useAvoidedOverlap() > 0;
  return (
    <View onLayout={useToastFloor()} style={{ backgroundColor: c.bg, paddingBottom: keyboard ? 0 : insets.bottom }}>
      {children}
    </View>
  );
}

/** The main button of a page at its bottom edge, and a text button under it. `line` = something scrolls behind it (S-09). */
export function Footer({ children, line }: { children: ReactNode; line?: boolean }) {
  const c = useColors();
  return (
    <View style={line && { borderTopWidth: 1, borderTopColor: c.line }}>
      <View style={[styles.narrow, styles.footer]}>{children}</View>
    </View>
  );
}

/**
 * S-02 while choosing several: "Cast" and its equals. Big text: "Cast" gets a line of its own.
 * `<Screen footer={<SelectionBar onCast={…} actions={[{ icon: 'queue', label: t('menu.addToQueue'), onPress }]} />}>`
 */
export function SelectionBar({ onCast, actions }: { onCast: () => void; actions: readonly ToolButtonProps[] }) {
  const c = useColors();
  const { fontScale, width } = useLayoutInfo();
  const stacked = atLeastScale(fontScale, 1.15) || width < 360;
  return (
    <View style={[styles.selection, stacked ? styles.selectionStacked : styles.selectionRow, { borderTopColor: c.line }]}>
      <Button icon="tv" label={t('actions.cast')} onPress={onCast} full={stacked} style={!stacked && styles.keep} />
      <View style={styles.selectionTools}>
        {actions.map((a) => (
          <ToolButton key={a.label} {...a} />
        ))}
      </View>
    </View>
  );
}

export interface TopBarProps {
  title?: string;
  sub?: string;
  /** `<IconButton>`, `<Button size="sm" kind="text">`, `<TvButton>`. */
  right?: ReactNode;
  onBack?: () => void;
  /** `close` = ✕ (S-22, "3 selected"), `down` = S-12. */
  icon?: Extract<IconName, 'back' | 'close' | 'down'>;
  /** Spoken name of that button. */
  backLabel?: string;
}
/** Header of a page: back, title, something at the right. */
export function TopBar({ title, sub, right, onBack = goBack, icon = 'back', backLabel }: TopBarProps) {
  const { stacked } = useLayoutInfo();
  return (
    <View style={styles.top}>
      <IconButton icon={icon} label={backLabel ?? t(icon === 'close' ? 'actions.close' : 'actions.back')} onPress={onBack} testID="back" />
      <View style={[styles.topTexts, stacked && styles.topRoom]}>
        {title ? (
          <Txt kind="title" lines={stacked ? 2 : 1}>
            {title}
          </Txt>
        ) : null}
        {sub ? (
          <Txt kind="caption" color="ink2" lines={stacked ? 2 : 1}>
            {sub}
          </Txt>
        ) : null}
      </View>
      {right ? <View style={styles.topRight}>{right}</View> : null}
    </View>
  );
}

/** Header of a tab: big title, icon buttons, the TV button; from 130 % text the TV button has its own line. `tv={false}`: Settings. */
export function TabHeader({ title, actions, tv = true }: { title: string; actions?: ReactNode; tv?: boolean }) {
  const { stacked } = useLayoutInfo();
  return (
    <View style={styles.tabHead}>
      <View style={styles.tabLine}>
        <Txt kind="display" style={styles.topTexts}>
          {title}
        </Txt>
        {actions}
        {tv && !stacked ? <TvButton /> : null}
      </View>
      {tv && stacked ? (
        <View style={styles.tvLine}>
          <TvButton />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  narrow: { width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center' },
  footer: { paddingHorizontal: 16, paddingVertical: 8, gap: 4 },
  selection: { borderTopWidth: 1, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 4 },
  selectionRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  selectionStacked: { gap: 8 },
  keep: { flexShrink: 0 },
  selectionTools: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, flexGrow: 1, flexShrink: 1, alignItems: 'flex-start' },
  // With big text a wide `right` ("Select all") goes under the title rather than breaking it.
  top: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', minHeight: 56, paddingLeft: 4, paddingRight: 8, paddingVertical: 4 },
  topTexts: { flex: 1, minWidth: 0 },
  topRoom: { minWidth: 150 },
  topRight: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto', flexShrink: 1 },
  tabHead: { paddingLeft: 20, paddingRight: 12, paddingVertical: 4 },
  tabLine: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: Math.max(HIT, 52) },
  tvLine: { flexDirection: 'row' },
});
