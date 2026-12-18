/** S-13 "Queue". */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { checkPlaylistName, createPlaylist, db } from '@/db';
import { playlistNameError } from '@/features/library/itemSheets';
import { useStable } from '@/features/library/useStable';
import { t } from '@/i18n';
import { currentEntry, type QueueEntry } from '@/queue/queue';
import { cast, playerView, useCast, usePosition } from '@/state';
import { Button, Dialog, Empty, formatClock, goToTab, Icon, IconButton, MenuSheet, PlaylistNameDialog, openTvPicker, Overline, RADIUS, Screen, SHADOW, SheetItem, showToast, subtitleOf, Thumb, TopBar, Txt, useBottomSpace, useColors, useLayoutInfo } from '@/ui';
import { miniLine } from '@/ui/player';

import { aside, placeInQueue, slotAt, upcoming } from './order';
import { QueueLine, QueueRow, type RowActions } from './QueueRow';

/** All rows are equally high, so that a place can be counted: two lines each from 130 % text. */
export const rowHeight = (fontScale: number, stacked: boolean) => (stacked ? Math.ceil(16 + fontScale * 2 * (22 + 18)) : Math.max(64, Math.ceil(16 + fontScale * (22 + 18))));

type Ask = 'menu' | 'clear' | 'name' | null;

export function QueueScreen() {
  const count = useCast((s) => s.queue.entries.length);
  const [ask, setAsk] = useState<Ask>(null);
  const close = () => setAsk(null);
  return (
    <Screen narrow header={<TopBar title={t('player:s13.title')} sub={count ? t('counts.item', { count }) : undefined} right={count ? <IconButton icon="moreV" label={t('player:s12.moreOptions')} onPress={() => setAsk('menu')} testID="more" /> : undefined} />}>
      {count ? (
        <Upcoming />
      ) : (
        <Empty icon="queue" title={t('player:s13.empty')}>
          <Button full label={t('actions.browseLibrary')} onPress={() => goToTab('index')} />
        </Empty>
      )}
      <MenuSheet
        visible={ask === 'menu'}
        onClose={() => setAsk((a) => (a === 'menu' ? null : a))}
        title={t('player:s13.title')}
        items={[
          { icon: 'bookmarkPlus', label: t('player:s13.saveAsPlaylist'), onPress: () => setAsk('name') },
          { icon: 'trash', label: t('actions.clear'), danger: true, onPress: () => setAsk('clear') },
        ]}
      />
      <Dialog
        visible={ask === 'clear'} danger title={t('player:s13.clearTitle')} body={t('player:s13.clearBody')} confirmLabel={t('actions.clear')} onCancel={close}
        onConfirm={() => {
          close();
          cast().clearQueue();
        }}
      />
      <PlaylistNameDialog
        visible={ask === 'name'} title={t('player:s13.saveAsPlaylist')} confirmLabel={t('actions.save')} check={(name) => playlistNameError(checkPlaylistName(db, name))} onCancel={close}
        onConfirm={(name) => {
          const made = createPlaylist(db, name, cast().getSnapshot().queue.entries.map((e) => e.item), Date.now());
          if (!made.ok) return;
          close();
          showToast(t('player:s13.saved', { name }));
        }}
      />
    </Screen>
  );
}

// ---------------------------------------------------------------- now playing

function NowCard() {
  const c = useColors();
  const item = useCast((s) => currentEntry(s.queue)?.item ?? null);
  const playing = useCast((s) => playerView(s) === 'playing');
  if (!item) return null;
  return (
    <View testID="now" style={[styles.now, { backgroundColor: c.accentSoft }]}>
      <Thumb item={item} width={item.kind === 'video' ? 72 : 48} />
      <View style={styles.fill}>
        <Txt kind="micro" weight={700} color="accent" heading accessibilityLabel={t('player:s13.nowPlaying')} style={styles.capitals}>
          {t('player:s13.nowPlaying')}
        </Txt>
        <Txt weight={600} lines={2}>
          {item.name}
        </Txt>
        {playing && item.kind !== 'photo' ? <Playing /> : <State />}
      </View>
      {playing ? <Icon name="wave" size={20} color="accent" width={2} /> : null}
    </View>
  );
}
/** "Playing · 12:40 of 48:05": the only part drawn again every second. */
function Playing() {
  const { positionMs, durationMs } = usePosition(1000);
  return (
    <Txt kind="caption" nums color="onAccentSoft">
      {t('player:s13.playing', { time: formatClock(positionMs), total: formatClock(durationMs) })}
    </Txt>
  );
}
function State() {
  const line = useCast(miniLine);
  return (
    <Txt kind="caption" color="onAccentSoft">
      {line}
    </Txt>
  );
}

// ---------------------------------------------------------------- what comes next

const NOT_KEPT = { disabled: true };
const EDGE = 56;
/** Points per frame when a row is held at the edge of the list. */
const SPEED = 9;
/** dp the finger must have gone toward an edge before the list scrolls there. */
const ARM = 12;
interface Carried {
  entry: QueueEntry;
  from: number;
  to: number;
}

const moveTo = (e: QueueEntry, to: number) => cast().moveInQueue(e.id, placeInQueue(cast().getSnapshot().queue, e.id, to));

function Upcoming() {
  const c = useColors();
  const { fontScale, stacked, height: windowHeight } = useLayoutInfo();
  const bottom = useBottomSpace('page');
  const queue = useCast((s) => s.queue);
  const { entries, index, repeat } = queue;
  const next = useMemo(() => upcoming({ entries, index, repeat }), [entries, index, repeat]);
  const row = rowHeight(fontScale, stacked);
  // Big text or a low window: the card scrolls away with the list instead of taking half of it.
  const pinned = !stacked && windowHeight >= 480;

  const [open, setOpen] = useState<number | null>(null);
  const [menu, setMenu] = useState<QueueEntry | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const place = menu ? next.findIndex((e) => e.id === menu.id) : -1;

  const list = useRef<FlashListRef<QueueEntry>>(null);
  const [y] = useState(() => new Animated.Value(0));
  const [carried, setCarried] = useState<Carried | null>(null);
  // What the finger is doing, outside React: it changes many times a second.
  const hand = useRef({ scroll: 0, head: 0, box: 0, start: 0, top: 0, dy: 0, timer: undefined as ReturnType<typeof setInterval> | undefined, now: null as Carried | null });
  useEffect(() => {
    const h = hand.current;
    return () => clearInterval(h.timer);
  }, []);

  const settle = () => {
    const h = hand.current;
    y.setValue(h.top);
    const to = slotAt(h.top + h.scroll - h.head, row, next.length);
    if (h.now && to !== h.now.to) {
      h.now = { ...h.now, to };
      setCarried(h.now);
    }
  };
  const lift = useStable((entry: QueueEntry, from: number) => {
    const h = hand.current;
    h.start = h.top = h.head + from * row - h.scroll;
    h.dy = 0;
    h.now = { entry, from, to: from };
    y.setValue(h.top);
    setOpen(null);
    setCarried(h.now);
    clearInterval(h.timer);
    h.timer = setInterval(() => {
      const lowest = h.head + next.length * row - h.box + bottom;
      // Only toward the edge the finger went to: a row lifted where it already lies at an edge (the last ones on screen of
      // a long queue) ran away down the list while the finger rested, and was let go far below (Q2-03).
      const step = h.top < EDGE && h.dy < -ARM ? -SPEED : h.top > h.box - bottom - row - EDGE && h.dy > ARM ? SPEED : 0;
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
    h.dy = dy;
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
    if (was.to !== was.from) moveTo(was.entry, was.to);
  });

  const play = useStable((e: QueueEntry) => {
    if (cast().playEntry(e.id) === 'needsTv') openTvPicker();
  });
  const remove = useStable((e: QueueEntry) => {
    setOpen(null);
    const removed = cast().removeFromQueue(e.id);
    if (removed) showToast(t('toast.removed'), { label: t('actions.undo'), onPress: () => cast().undoRemove(removed) });
  });
  const showMenu = useStable((e: QueueEntry) => {
    setMenu(e);
    setMenuOpen(true);
  });
  const actions = useMemo<RowActions>(() => ({ play, menu: showMenu, remove, reveal: setOpen, lift, carry, drop }), [play, showMenu, remove, lift, carry, drop]);

  const header = (
    <View onLayout={(e) => void (hand.current.head = e.nativeEvent.layout.height)}>
      {pinned ? null : <NowCard />}
      {next.length ? <Overline title={t('player:s13.next')} /> : null}
    </View>
  );
  return (
    <>
      {pinned ? <NowCard /> : null}
      <View style={styles.fill} onLayout={(e) => void (hand.current.box = e.nativeEvent.layout.height)}>
        <FlashList
          ref={list}
          testID="queue"
          data={next}
          extraData={[open, carried, row]}
          keyExtractor={(e) => String(e.id)}
          scrollEnabled={!carried}
          // Else the list runs after the row at its top when that one is carried away.
          maintainVisibleContentPosition={NOT_KEPT}
          scrollEventThrottle={16}
          onScroll={(e) => {
            if (!hand.current.now) hand.current.scroll = e.nativeEvent.contentOffset.y;
          }}
          onScrollBeginDrag={() => setOpen(null)}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: bottom }}
          renderItem={({ item, index: i }) => (
            <QueueRow entry={item} index={i} height={row} open={open === item.id} lifted={carried?.entry.id === item.id} aside={carried ? aside(i, carried.from, carried.to) : 0} actions={actions} />
          )}
        />
        {carried ? (
          <Animated.View testID="carried" pointerEvents="none" style={[styles.carried, { height: row, backgroundColor: c.surface, boxShadow: SHADOW.float, transform: [{ translateY: y }] }]}>
            <QueueLine entry={carried.entry} height={row} />
          </Animated.View>
        ) : null}
      </View>
      {menu ? (
        <MenuSheet
          visible={menuOpen}
          onClose={() => setMenuOpen(false)}
          head={<SheetItem item={menu.item} sub={subtitleOf(menu.item)} />}
          items={[
            place > 0 && { icon: 'up', label: t('menu.moveUp'), onPress: () => moveTo(menu, place - 1) },
            place >= 0 && place < next.length - 1 && { icon: 'down', label: t('menu.moveDown'), onPress: () => moveTo(menu, place + 1) },
            { icon: 'trash', label: t('actions.remove'), danger: true, onPress: () => remove(menu) },
          ]}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  now: { flexDirection: 'row', alignItems: 'center', gap: 14, marginHorizontal: 16, marginTop: 4, marginBottom: 8, padding: 12, paddingRight: 14, borderRadius: RADIUS.card },
  capitals: { textTransform: 'uppercase', letterSpacing: 0.6 },
  carried: { position: 'absolute', left: 6, right: 6, top: 0, borderRadius: RADIUS.mini, justifyContent: 'center' },
});
