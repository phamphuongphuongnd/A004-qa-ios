/** The grids of S-02, S-03 and S-06: thousands of pictures with months that stick, and albums as cards. */
import { FlashList, type ViewToken } from '@shopify/flash-list';
import { memo, useMemo, useState, type ReactElement } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import type { MediaItem } from '@/media/types';
import type { LibraryGroup, LibrarySort } from '@/sources/library';
import { cardColumns, cellWidth, CoverCard, countsLine, MediaTile, photoColumns, SectionTitle, useColors, type IconName } from '@/ui';

import { formatSigns, useMightNotPlay, type CardSigns } from './cardSigns';
import { groupName } from './groups';
import { gridRows, type GridRow } from './rows';
import type { useSelection } from './useSelection';
import { useStable } from './useStable';

const GAP = 3;
const CARD_GAP = 12;
const SIDE = 16;

/** Width of the list itself: on a tablet the tabs stand beside it. */
function useOwnWidth() {
  const window = useWindowDimensions();
  const [own, setOwn] = useState<{ of: number; width: number } | null>(null);
  return {
    width: own?.of === window.width ? own.width : window.width,
    fontScale: window.fontScale,
    onLayout: (e: { nativeEvent: { layout: { width: number } } }) => setOwn({ of: window.width, width: e.nativeEvent.layout.width }),
  };
}

interface TileProps {
  item: MediaItem;
  width: number;
  onPress: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
  selected?: boolean;
  playing: boolean;
  favorite: boolean;
  progress?: number;
  busy: boolean;
}
/** Only films have a format to worry about: photos do not pay for it. */
const FilmTile = memo(function FilmTile(p: TileProps) {
  return <MediaTile {...p} warn={useMightNotPlay(p.item)} />;
});

export interface MediaGridProps {
  items: readonly MediaItem[];
  sort: LibrarySort;
  signs: CardSigns;
  /** Left out: no choosing of several (S-06 "See all"). */
  selection?: ReturnType<typeof useSelection>;
  onPress: (item: MediaItem) => void;
  /** The end is near: `loader.more()`. */
  onEnd?: () => void;
  header?: ReactElement | null;
  bottom: number;
  /** false: no months between the pictures (S-03). */
  months?: boolean;
}

export function MediaGrid({ items, sort, signs, selection, onPress, onEnd, header, bottom, months: byMonth = true }: MediaGridProps) {
  const c = useColors();
  const { width, fontScale, onLayout } = useOwnWidth();
  const columns = photoColumns(width, fontScale);
  const cell = cellWidth(width, columns, GAP);
  const { rows, months } = useMemo(() => gridRows(items, byMonth ? sort : null), [items, sort, byMonth]);

  const choosing = !!selection?.active;
  const press = useStable((item: MediaItem) => (choosing ? selection.toggle(item) : onPress(item)));
  const hold = useStable((item: MediaItem) => selection?.toggle(item));
  // A new array on every draw of the screen above would draw every card again (P-03).
  const extra = useMemo(() => [selection?.state, signs, cell, c], [selection?.state, signs, cell, c]);
  const look = useStable(({ viewableItems }: { viewableItems: ViewToken<GridRow>[] }) => formatSigns.look(viewableItems.flatMap((v) => (v.item.type === 'item' ? [v.item.item] : []))));

  const draw = ({ item: row }: { item: GridRow }) => {
    if (row.type === 'month') return <SectionTitle title={row.title} style={{ backgroundColor: c.bg }} />;
    const { item, place } = row;
    const Tile = item.kind === 'video' ? FilmTile : MediaTile;
    return (
      // FlashList gives every column the same share of the width: the gaps are made by moving the pictures inside it.
      <View style={{ paddingBottom: GAP, paddingLeft: ((place % columns) * GAP) / columns }}>
        <Tile
          item={item}
          width={cell}
          onPress={press}
          onLongPress={selection && hold}
          selected={choosing ? selection.has(item.key) : undefined}
          playing={signs.playing === item.key}
          favorite={signs.favorites.has(item.key)}
          progress={signs.seen.get(item.key)}
          busy={signs.busy === item.key}
        />
      </View>
    );
  };

  return (
    <View style={styles.fill} onLayout={onLayout}>
      <FlashList
        key={columns}
        testID="media-grid"
        data={rows}
        renderItem={draw}
        // What a card shows besides its item.
        extraData={extra}
        keyExtractor={keyOf}
        getItemType={typeOf}
        numColumns={columns}
        overrideItemLayout={(layout, row) => void (row.type === 'month' && (layout.span = columns))}
        stickyHeaderIndices={months}
        // A new photo at the top is seen at once; further down the grid stays where it is.
        maintainVisibleContentPosition={NEW_ON_TOP}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: bottom }}
        onEndReached={onEnd}
        onEndReachedThreshold={2}
        onViewableItemsChanged={look}
        // Rows are drawn ~2 screens ahead (default 250): a fast fling meets pictures already asked for, not empty cells. qa/l1/grid-perf.py measures it.
        drawDistance={DRAW_AHEAD}
      />
    </View>
  );
}
/** dp. */
const DRAW_AHEAD = 800;
const keyOf = (r: GridRow) => r.key;
const NEW_ON_TOP = { autoscrollToTopThreshold: 40 };
const typeOf = (r: GridRow) => r.type;

interface CoverGridProps {
  groups: readonly LibraryGroup[];
  icon: IconName;
  /** "148 photos" · "12 songs". */
  kind: MediaItem['kind'];
  onPress: (group: LibraryGroup) => void;
  header?: ReactElement | null;
  bottom: number;
}
/** Albums and folders: big cover, name, how many. */
export function CoverGrid({ groups, icon, kind, onPress, header, bottom }: CoverGridProps) {
  const { width, fontScale, onLayout } = useOwnWidth();
  const columns = cardColumns(width, fontScale);
  const cell = cellWidth(width - 2 * SIDE, columns, CARD_GAP);
  return (
    <View style={styles.fill} onLayout={onLayout}>
      <FlashList
        key={columns}
        testID="cover-grid"
        data={groups}
        extraData={cell}
        numColumns={columns}
        keyExtractor={idOf}
        ListHeaderComponent={header ? <View style={styles.wide}>{header}</View> : null}
        contentContainerStyle={{ paddingHorizontal: SIDE, paddingTop: 4, paddingBottom: bottom }}
        renderItem={({ item: g, index }) => (
          <View style={{ paddingBottom: SIDE, paddingLeft: ((index % columns) * CARD_GAP) / columns }}>
            <CoverCard title={groupName(g)} sub={countsLine({ [kind]: g.count })} uris={[g.coverUri]} icon={icon} width={cell} onPress={() => onPress(g)} />
          </View>
        )}
      />
    </View>
  );
}
const idOf = (g: LibraryGroup) => g.id;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  /** Out of the side margins of the cards: chips go from edge to edge. */
  wide: { marginHorizontal: -SIDE },
});
