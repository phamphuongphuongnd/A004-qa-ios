import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { t } from '@/i18n';

import { Icon, Spinner, type IconName } from './Icon';
import { cellWidth, stackRows, useLayoutInfo } from './layout';
import { useColors } from './theme';
import { RADIUS, type ColorName } from './tokens';
import { Txt } from './Txt';

export type Tone = 'success' | 'warning' | 'error' | 'neutral' | 'card';
const TONES: Record<Tone, { bg: ColorName; fg: ColorName; icon: ColorName }> = {
  success: { bg: 'accentSoft', fg: 'onAccentSoft', icon: 'accent' },
  warning: { bg: 'warningSoft', fg: 'onWarningSoft', icon: 'warning' },
  error: { bg: 'errorSoft', fg: 'onErrorSoft', icon: 'error' },
  neutral: { bg: 'surface2', fg: 'ink', icon: 'ink2' },
  card: { bg: 'surface', fg: 'ink', icon: 'accent' },
};

export interface NoteProps {
  text: string;
  sub?: string;
  icon?: IconName;
  tone?: Tone;
  /** `<Button size="sm" kind="plain|soft">` and / or an `<IconButton icon="close">`. */
  action?: ReactNode;
  /** Appears while the person is reading: say it. */
  live?: boolean;
  style?: StyleProp<ViewStyle>;
}
/** A strip inside a screen: "Not every TV plays every file…", "2 files can't be found · Remove", "Reconnect to Living Room TV". */
export function Note({ text, sub, icon = 'info', tone = 'neutral', action, live, style }: NoteProps) {
  const c = useColors();
  const look = TONES[tone];
  const { fontScale } = useWindowDimensions();
  const stacked = !!action && stackRows(fontScale);
  return (
    <View
      accessibilityLiveRegion={live ? 'polite' : undefined}
      style={[styles.note, { backgroundColor: c[look.bg], borderColor: tone === 'card' ? c.line : c[look.bg] }, !!action && (stacked ? styles.noteStacked : styles.noteAction), style]}
    >
      <View style={[styles.noteMain, !stacked && !!action && styles.grow]}>
        <Icon name={icon} size={20} color={look.icon} />
        <View style={styles.grow}>
          <Txt kind={action ? 'label' : 'caption'} color={look.fg}>
            {text}
          </Txt>
          {sub ? (
            <Txt kind="caption" color={look.fg}>
              {sub}
            </Txt>
          ) : null}
        </View>
      </View>
      {action ? <View style={styles.actions}>{action}</View> : null}
    </View>
  );
}

/** "Beta": what we have not checked on a real TV. */
export function Beta() {
  return (
    <View style={[styles.beta, { backgroundColor: useColors().warningSoft }]}>
      <Txt kind="micro" weight={700} color="warning">
        {t('remote:s23.beta')}
      </Txt>
    </View>
  );
}

/** "● Connected". The word always comes with the dot. */
export function Status({ text, on, color = 'ink2' }: { text: string; on: boolean; color?: ColorName }) {
  const c = useColors();
  return (
    <View style={styles.status}>
      <View style={[styles.statusDot, { backgroundColor: on ? c.online : c.offline }]} />
      <Txt kind="caption" color={color} style={styles.shrink}>
        {text}
      </Txt>
    </View>
  );
}

export interface EmptyProps {
  icon: IconName;
  title: string;
  body?: string;
  /** `error`, `warning`: something went wrong (product.md §5.1). */
  tone?: 'neutral' | 'warning' | 'error';
  /** Its buttons, `<Button full>`, the first one primary. */
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}
/** A whole screen with nothing to show, or an error: round icon, headline, one sentence, buttons. */
export function Empty({ icon, title, body, tone = 'neutral', children, style }: EmptyProps) {
  const c = useColors();
  const look = tone === 'neutral' ? TONES.success : TONES[tone];
  return (
    <View style={[styles.empty, style]}>
      <View style={[styles.disc, { backgroundColor: c[look.bg] }]}>
        <Icon name={icon} size={38} color={look.icon} width={1.6} />
      </View>
      <Txt kind="titleLg" center>
        {title}
      </Txt>
      {body ? (
        <Txt kind="bodyLg" color="ink2" center>
          {body}
        </Txt>
      ) : null}
      {children ? <View style={styles.emptyButtons}>{children}</View> : null}
    </View>
  );
}

/** Waiting in the middle of a screen or sheet. */
export function Loading({ text }: { text?: string }) {
  return (
    <View style={styles.loading}>
      <Spinner size={32} label={text ? undefined : t('a11y.loading')} />
      {text ? (
        <Txt color="ink2" center accessibilityLiveRegion="polite">
          {text}
        </Txt>
      ) : null}
    </View>
  );
}

/** Grey shape while something loads. */
export function Skeleton({ width = '100%', height, radius = 8, style }: { width?: number | `${number}%`; height: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  return <View importantForAccessibility="no" style={[{ width, height, borderRadius: radius, backgroundColor: useColors().surface3 }, style]} />;
}

/** In place of a photo grid. `columns` from `photoColumns()`, as the grid itself. */
export function GridSkeleton({ columns, width }: { columns: number; width: number }) {
  const { height } = useLayoutInfo();
  const cell = cellWidth(width, columns, 3);
  return (
    <View accessible accessibilityLabel={t('a11y.loading')} style={styles.grid}>
      {Array.from({ length: columns * Math.ceil(height / cell) }, (_, i) => (
        <Skeleton key={i} width={cell} height={cell} radius={0} />
      ))}
    </View>
  );
}

/** In place of a list of `<Row>`. */
export function ListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <View accessible accessibilityLabel={t('a11y.loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.listRow}>
          <Skeleton width={48} height={48} radius={RADIUS.thumb} />
          <View style={styles.listTexts}>
            <Skeleton width={i % 2 ? '55%' : '70%'} height={14} />
            <Skeleton width="35%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Page dots of S-01. Spoken as one thing by the screen that shows them. */
export function Dots({ count, at }: { count: number; at: number }) {
  const c = useColors();
  return (
    <View style={styles.dots} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.dot, { width: i === at ? 22 : 8, backgroundColor: i === at ? c.accent : c.grab }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  note: { borderRadius: RADIUS.field, borderWidth: 1, marginHorizontal: 16, paddingHorizontal: 14, paddingVertical: 12 },
  noteMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  noteAction: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingRight: 6, minHeight: 60 },
  noteStacked: { paddingBottom: 4 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  beta: { minHeight: 22, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 11, alignSelf: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 32, paddingVertical: 24 },
  disc: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyButtons: { alignSelf: 'center', width: '100%', maxWidth: 360, gap: 8, marginTop: 20 },
  loading: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, overflow: 'hidden', flex: 1 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 14, height: 64, paddingHorizontal: 16 },
  listTexts: { flex: 1, gap: 8 },
  dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  dot: { height: 8, borderRadius: 4 },
});
