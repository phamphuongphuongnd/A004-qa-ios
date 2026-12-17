/** S-20 "Favorites": a grid like S-02, newest first; a song is its cover with the name on it. A long press chooses several. */
import { FlashList, type ViewToken } from '@shopify/flash-list';
import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { db, listFavorites, removeFavorite, useLive } from '@/db';
import { addToQueue, castMany } from '@/features/library/actions';
import { formatSigns, useCardSigns, useMightNotPlay } from '@/features/library/cardSigns';
import { ChoosingHead } from '@/features/library/Choosing';
import { useItemSheets } from '@/features/library/itemSheets';
import { useSelection } from '@/features/library/useSelection';
import { useStable } from '@/features/library/useStable';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { Button, cellWidth, goToTab, MediaTile, photoColumns, SelectionBar, showToast, Txt, useBottomSpace, useColors, useHideTabBar } from '@/ui';

import { Frame, Measured, Nothing } from './Frame';
import type { Lost } from './lost';
import { listOf, openAt, playable } from './saved';
import { lostWords, useLost } from './useLost';

const GAP = 3;

interface FavoriteProps {
  item: MediaItem;
  width: number;
  lost?: Lost;
  playing: boolean;
  progress?: number;
  selected?: boolean;
  onPress: (item: MediaItem) => void;
  onLongPress: (item: MediaItem) => void;
}
/** No ♥ on it: here every item has one. */
const Favorite = memo(function Favorite({ lost, ...tile }: FavoriteProps) {
  const c = useColors();
  const { item } = tile;
  const warn = useMightNotPlay(item);
  const words = lostWords(lost) ?? (item.kind === 'audio' ? item.name : null);
  const onPicture = !!item.thumbUri;
  return (
    <View>
      <View style={lost && styles.dim}>
        <MediaTile {...tile} warn={warn && !lost} />
      </View>
      {words ? (
        // The tile says its own name already; why it is dim, it does not.
        <View pointerEvents="none" accessible={!!lost} importantForAccessibility={lost ? 'yes' : 'no-hide-descendants'} accessibilityElementsHidden={!lost} style={[styles.words, { backgroundColor: onPicture ? c.photoShade : c.surface3 }]}>
          <Txt kind="micro" weight={600} lines={2} color={onPicture ? 'onPhoto' : 'ink'} maxFontSizeMultiplier={1.6}>
            {words}
          </Txt>
        </View>
      ) : null}
    </View>
  );
});

export function Favorites() {
  const rows = useLive(() => listFavorites(db), [], ['favorites']);
  const items = useMemo(() => rows.map((r) => r.item), [rows]);
  const loader = useMemo(() => listOf(items), [items]);
  const { lost, ifThere } = useLost(items);
  const signs = useCardSigns();
  const selection = useSelection(loader, items.length);
  const sheets = useItemSheets({ onAdded: selection.clear });
  const bottom = useBottomSpace();
  useHideTabBar(selection.active);

  const press = useStable((item: MediaItem) => {
    if (selection.active) selection.toggle(item);
    else void ifThere(item, () => openAt(items, items.findIndex((i) => i.key === item.key), lost));
  });
  const hold = useStable(selection.toggle);
  const look = useStable(({ viewableItems }: { viewableItems: ViewToken<MediaItem>[] }) => formatSigns.look(viewableItems.map((v) => v.item)));
  const unlike = (chosen: readonly MediaItem[]) => {
    db.transaction(() => chosen.forEach((i) => removeFavorite(db, i.key)));
    showToast(t('toast.favoriteRemoved'));
  };

  return (
    <>
      <Frame
        head={selection.active ? <ChoosingHead high selection={selection} /> : undefined}
        footer={
          selection.active ? (
            <SelectionBar
              onCast={() => void selection.finish((chosen) => castMany(playable(chosen, lost)))}
              actions={[
                { icon: 'queue', label: t('menu.addToQueue'), onPress: () => void selection.finish((chosen) => addToQueue(playable(chosen, lost))) },
                { icon: 'plus', label: t('menu.addToPlaylist'), onPress: () => void selection.peek(sheets.addToPlaylist) },
                { icon: 'heartOn', label: t('menu.removeFavorite'), onPress: () => void selection.finish(unlike) },
              ]}
            />
          ) : undefined
        }
      >
        {(chips) =>
          items.length ? (
            <Measured>
              {(width, fontScale) => {
                const columns = photoColumns(width, fontScale);
                const cell = cellWidth(width, columns, GAP);
                return (
                  <FlashList
                    key={columns}
                    testID="favorites"
                    data={items}
                    extraData={[selection.state, signs, lost, cell]}
                    numColumns={columns}
                    keyExtractor={(i) => i.key}
                    getItemType={(i) => i.kind}
                    ListHeaderComponent={chips}
                    contentContainerStyle={{ paddingTop: chips ? 0 : 4, paddingBottom: bottom }}
                    onViewableItemsChanged={look}
                    renderItem={({ item, index }) => (
                      <View style={{ paddingBottom: GAP, paddingLeft: ((index % columns) * GAP) / columns }}>
                        <Favorite
                          item={item}
                          width={cell}
                          lost={lost.get(item.key)}
                          playing={signs.playing === item.key}
                          progress={signs.seen.get(item.key)}
                          selected={selection.active ? selection.has(item.key) : undefined}
                          onPress={press}
                          onLongPress={hold}
                        />
                      </View>
                    )}
                  />
                );
              }}
            </Measured>
          ) : (
            <Nothing icon="heart" title={t('saved:empty.favorites.title')} body={t('saved:empty.favorites.body')} top={chips}>
              <Button full label={t('actions.browseLibrary')} onPress={() => goToTab('index')} />
            </Nothing>
          )
        }
      </Frame>
      {sheets.element}
    </>
  );
}

const styles = StyleSheet.create({
  dim: { opacity: 0.45 },
  words: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 8, paddingVertical: 5 },
});
