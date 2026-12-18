/** The items of a playlist in their order; a row that is held can be carried to another place. Held at the edge, the list moves on. */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { AndroidHaptics, ImpactFeedbackStyle, impactAsync, performAndroidHapticsAsync } from 'expo-haptics';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { db, getSetting, type PlaylistEntry } from '@/db';
import { useStable } from '@/features/library/useStable';
import { aside, slotAt } from '@/features/player/queue/order';
import { rowHeight } from '@/features/player/queue/QueueScreen';
import { RADIUS, SHADOW, useBottomSpace, useColors, useLayoutInfo } from '@/ui';
import { IS_ANDROID } from '@/ui/platform';

import { SortLine, SortRow, type RowActions } from './SortRow';
import type { LostItems } from './useLost';

const NOT_KEPT = { disabled: true };
const EDGE = 56;
/** Points per frame when a row is held at the edge of the list. */
const SPEED = 9;

/** The row came loose: a light tick, unless "Vibrate on tap" is off (S-26). */
function tick(): void {
  if (!getSetting(db, 'vibrateOnTap')) return;
  void (IS_ANDROID ? performAndroidHapticsAsync(AndroidHaptics.Long_Press) : impactAsync(ImpactFeedbackStyle.Medium)).catch(() => undefined);
}

interface SortListProps {
  entries: readonly PlaylistEntry[];
  lost: LostItems;
  /** Key of the item on the TV. */
  playing: string | null;
  header: ReactElement;
  onOpen: (e: PlaylistEntry) => void;
  onMenu: (e: PlaylistEntry) => void;
  onRemove: (e: PlaylistEntry) => void;
  onMove: (e: PlaylistEntry, to: number) => void;
}
interface Carried {
  entry: PlaylistEntry;
  from: number;
  to: number;
}

export function SortList({ entries, lost, playing, header, onOpen, onMenu, onRemove, onMove }: SortListProps) {
  const c = useColors();
  const { fontScale, stacked } = useLayoutInfo();
  const bottom = useBottomSpace();
  const row = rowHeight(fontScale, stacked);
  const [open, setOpen] = useState<string | null>(null);
  const list = useRef<FlashListRef<PlaylistEntry>>(null);
  const [y] = useState(() => new Animated.Value(0));
  const [carried, setCarried] = useState<Carried | null>(null);
  // What the finger is doing, outside React: it changes many times a second.
  const hand = useRef({ scroll: 0, head: 0, box: 0, start: 0, top: 0, timer: undefined as ReturnType<typeof setInterval> | undefined, now: null as Carried | null });
  useEffect(() => {
    const h = hand.current;
    return () => clearInterval(h.timer);
  }, []);

  const settle = () => {
    const h = hand.current;
    y.setValue(h.top);
    const to = slotAt(h.top + h.scroll - h.head, row, entries.length);
    if (h.now && to !== h.now.to) {
      h.now = { ...h.now, to };
      setCarried(h.now);
    }
  };
  const lift = useStable((entry: PlaylistEntry, from: number) => {
    const h = hand.current;
    tick();
    h.start = h.top = h.head + from * row - h.scroll;
    h.now = { entry, from, to: from };
    y.setValue(h.top);
    setOpen(null);
    setCarried(h.now);
    clearInterval(h.timer);
    h.timer = setInterval(() => {
      const lowest = h.head + entries.length * row - h.box + bottom;
      const step = h.top < EDGE ? -SPEED : h.top > h.box - bottom - row - EDGE ? SPEED : 0;
      const to = Math.max(0, Math.min(Math.max(0, lowest), h.scroll + step));
      if (!step || to === h.scroll) return;
      h.scroll = to;
      list.current?.scrollToOffset({ offset: to, animated: false });
      settle();
    }, 16);
  });
  const carry = useStable((dy: number) => {
    const h = hand.current;
    if (!h.now) return;
    // Not under the mini-player or the bar of the phone, where the row in the hand would be out of sight.
    h.top = Math.max(0, Math.min(h.box - bottom - row, h.start + dy));
    settle();
  });
  const drop = useStable(() => {
    const h = hand.current;
    clearInterval(h.timer);
    const was = h.now;
    h.now = null;
    if (!was) return;
    setCarried(null);
    if (was.to !== was.from) onMove(was.entry, was.to);
  });
  const remove = useStable((e: PlaylistEntry) => {
    setOpen(null);
    onRemove(e);
  });
  const [press, menu] = [useStable(onOpen), useStable(onMenu)];
  const actions = useMemo<RowActions>(() => ({ open: press, menu, remove, reveal: setOpen, lift, carry, drop }), [press, menu, remove, lift, carry, drop]);

  return (
    <View style={styles.fill} onLayout={(e) => void (hand.current.box = e.nativeEvent.layout.height)}>
      <FlashList
        ref={list}
        testID="entries"
        data={entries}
        extraData={[open, carried, row, lost, playing]}
        keyExtractor={(e) => e.id}
        scrollEnabled={!carried}
        // Else the list runs after the row at its top when that one is carried away.
        maintainVisibleContentPosition={NOT_KEPT}
        scrollEventThrottle={16}
        onScroll={(e) => {
          if (!hand.current.now) hand.current.scroll = e.nativeEvent.contentOffset.y;
        }}
        onScrollBeginDrag={() => setOpen(null)}
        ListHeaderComponent={<View onLayout={(e) => void (hand.current.head = e.nativeEvent.layout.height)}>{header}</View>}
        contentContainerStyle={{ paddingBottom: bottom }}
        renderItem={({ item, index: i }) => (
          <SortRow
            entry={item}
            index={i}
            height={row}
            lost={lost.get(item.item.key)}
            playing={playing === item.item.key}
            open={open === item.id}
            lifted={carried?.entry.id === item.id}
            aside={carried ? aside(i, carried.from, carried.to) : 0}
            actions={actions}
          />
        )}
      />
      {carried ? (
        <Animated.View testID="carried" pointerEvents="none" style={[styles.carried, { height: row, backgroundColor: c.surface, boxShadow: SHADOW.float, transform: [{ translateY: y }] }]}>
          <SortLine entry={carried.entry} height={row} lost={lost.get(carried.entry.item.key)} />
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  carried: { position: 'absolute', left: 6, right: 6, top: 0, borderRadius: RADIUS.mini, justifyContent: 'center' },
});
