/**
 * One row of S-21: a tap plays it, "⋯" opens its menu, held anywhere it comes loose and follows the finger, a swipe to the
 * left shows "Remove". For a screen reader: "Move up" and "Move down" in the menu.
 */
import { memo, useEffect, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture } from 'react-native-gesture-handler';

import type { PlaylistEntry } from '@/db';
import { t } from '@/i18n';
import { Button, HIT, Icon, Row, subtitleOf, Thumb, useColors } from '@/ui';

import type { Lost } from './lost';
import { lostWords } from './useLost';

export interface RowActions {
  open: (e: PlaylistEntry) => void;
  menu: (e: PlaylistEntry) => void;
  remove: (e: PlaylistEntry) => void;
  /** This row shows "Remove" now; null = none does. */
  reveal: (id: string | null) => void;
  lift: (e: PlaylistEntry, index: number) => void;
  carry: (dy: number) => void;
  drop: () => void;
}
interface LineProps {
  entry: PlaylistEntry;
  height: number;
  lost?: Lost;
  playing?: boolean;
}
interface SortRowProps extends LineProps {
  index: number;
  open: boolean;
  /** Its picture is under the finger: only the empty place is left. */
  lifted: boolean;
  /** One row up or down, to make room. */
  aside: -1 | 0 | 1;
  actions: RowActions;
}
const REMOVE = 104;
/** Held this long without moving. Before that the finger scrolls the list. */
const HOLD_MS = 350;

export const SortRow = memo(function SortRow({ index, open, lifted, aside, actions, ...line }: SortRowProps) {
  const c = useColors();
  const { entry, height } = line;
  const [x] = useState(() => new Animated.Value(0));
  const slide = (to: number) => Animated.spring(x, { toValue: to, useNativeDriver: true, bounciness: 0, speed: 20 }).start();
  useEffect(() => {
    Animated.spring(x, { toValue: open ? -REMOVE : 0, useNativeDriver: true, bounciness: 0, speed: 20 }).start();
    // The cell is used again for another item: it starts closed.
  }, [x, open, entry.id]);
  const swipe = usePanGesture({
    runOnJS: true,
    activeOffsetX: [-12, open ? 12 : 10_000],
    failOffsetY: [-12, 12],
    onUpdate: (e) => x.setValue(Math.max(-REMOVE * 1.3, Math.min(0, (open ? -REMOVE : 0) + e.translationX))),
    onDeactivate: (e) => {
      const stays = (open ? -REMOVE : 0) + e.translationX < -REMOVE / 2;
      slide(stays ? -REMOVE : 0);
      actions.reveal(stays ? entry.id : null);
    },
  });
  const carry = usePanGesture({
    runOnJS: true,
    activateAfterLongPress: HOLD_MS,
    onActivate: () => actions.lift(entry, index),
    onUpdate: (e) => actions.carry(e.translationY),
    onFinalize: () => actions.drop(),
  });
  const touch = useCompetingGestures(swipe, carry);
  return (
    // Always a view of its own: one that only becomes one when it is lifted takes the touch away from the finger (docs/lanes/UI.md).
    <View collapsable={false} style={[{ height, opacity: lifted ? 0 : 1 }, aside !== 0 && { transform: [{ translateY: aside * height }] }]}>
      <View style={[StyleSheet.absoluteFill, styles.behind]} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!open}>
        <Button size="sm" kind="danger" label={t('actions.remove')} a11yLabel={`${t('actions.remove')} ${entry.item.name}`} onPress={() => actions.remove(entry)} style={styles.remove} />
      </View>
      <GestureDetector gesture={touch}>
        <Animated.View style={{ backgroundColor: c.bg, transform: [{ translateX: x }] }}>
          <SortLine {...line} onPress={() => (open ? actions.reveal(null) : actions.open(entry))}>
            <Pressable testID={`more-${index}`} accessibilityRole="button" accessibilityLabel={t('a11y.moreFor', { name: entry.item.name })} onPress={() => actions.menu(entry)} style={styles.more}>
              <Icon name="moreV" size={20} color="ink2" />
            </Pressable>
          </SortLine>
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

/** The drawing: in the list, and under the finger. */
export function SortLine({ entry: { item }, height, lost, playing, children, onPress }: LineProps & { children?: ReactNode; onPress?: () => void }) {
  return (
    <Row
      lead={<Thumb item={item} />}
      title={item.name}
      sub={lostWords(lost) ?? subtitleOf({ ...item, folder: item.kind === 'audio' ? item.folder : undefined })}
      dim={!!lost}
      active={playing}
      minHeight={height}
      onPress={onPress}
      right={
        children ?? (
          <View style={styles.more}>
            <Icon name="moreV" size={20} color="ink2" />
          </View>
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  behind: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  remove: { width: REMOVE },
  more: { width: HIT, minHeight: HIT, alignItems: 'center', justifyContent: 'center' },
});
