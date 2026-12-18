/** One row of S-13: a tap plays it, the grip carries it, a tap on the grip opens its menu, a swipe to the left shows "Remove". */
import { memo, useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { t } from '@/i18n';
import type { QueueEntry } from '@/queue/queue';
import { Button, HIT, Icon, Row, subtitleOf, Thumb, useColors } from '@/ui';

export interface RowActions {
  play: (e: QueueEntry) => void;
  menu: (e: QueueEntry) => void;
  remove: (e: QueueEntry) => void;
  /** This row shows "Remove" now; null = none does. */
  reveal: (id: number | null) => void;
  lift: (e: QueueEntry, index: number) => void;
  carry: (dy: number) => void;
  drop: () => void;
}
export interface QueueRowProps {
  entry: QueueEntry;
  index: number;
  height: number;
  open: boolean;
  /** Its picture is carried by the finger: only the empty place is left. */
  lifted: boolean;
  /** One row up or down, to make room. */
  aside: -1 | 0 | 1;
  actions: RowActions;
}
const REMOVE = 104;

export const QueueRow = memo(function QueueRow({ entry, index, height, open, lifted, aside, actions }: QueueRowProps) {
  const c = useColors();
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
  const grip = usePanGesture({
    runOnJS: true,
    minDistance: 4,
    onActivate: () => actions.lift(entry, index),
    onUpdate: (e) => actions.carry(e.translationY),
    onFinalize: () => actions.drop(),
  });
  return (
    // Always a view of its own: one that only becomes one when it is lifted takes the touch away from the finger (docs/lanes/UI.md).
    <View collapsable={false} style={[{ height, opacity: lifted ? 0 : 1 }, aside !== 0 && { transform: [{ translateY: aside * height }] }]}>
      <View style={[StyleSheet.absoluteFill, styles.behind]} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!open}>
        <Button size="sm" kind="danger" label={t('actions.remove')} a11yLabel={`${t('actions.remove')} ${entry.item.name}`} onPress={() => actions.remove(entry)} style={styles.remove} />
      </View>
      <GestureDetector gesture={swipe}>
        <Animated.View style={{ backgroundColor: c.bg, transform: [{ translateX: x }] }}>
          <QueueLine
            entry={entry}
            height={height}
            onPress={() => (open ? actions.reveal(null) : actions.play(entry))}
            onLongPress={() => actions.menu(entry)}
            grip={
              <GestureDetector gesture={grip}>
                <Pressable testID={`grip-${index}`} accessibilityRole="button" accessibilityLabel={t('a11y.moreFor', { name: entry.item.name })} onPress={() => actions.menu(entry)} style={styles.grip}>
                  <Icon name="grip" size={20} color="ink2" width={2.5} />
                </Pressable>
              </GestureDetector>
            }
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

/** The drawing: in the list, and under the finger. */
export function QueueLine({ entry: { item }, height, grip, onPress, onLongPress }: { entry: QueueEntry; height: number; grip?: React.ReactNode; onPress?: () => void; onLongPress?: () => void }) {
  return (
    <Row
      lead={<Thumb item={item} />}
      title={item.name}
      sub={subtitleOf({ ...item, folder: item.kind === 'audio' ? item.folder : undefined })}
      minHeight={height}
      onPress={onPress}
      onLongPress={onLongPress}
      right={
        grip ?? (
          <View style={styles.grip}>
            <Icon name="grip" size={20} width={2.5} />
          </View>
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  behind: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  remove: { width: REMOVE },
  grip: { width: HIT, minHeight: HIT, alignItems: 'center', justifyContent: 'center' },
});
