/** S-20 Saved (tab 2): playlists, favorites, what was cast lately. */
import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';

import { checkPlaylistName, clearRecents, createPlaylist, db, listPlaylists, listRecents, PLAYLIST_NAME_MAX, useLive, type PlaylistSummary } from '@/db';
import { playlistNameError, useItemSheets } from '@/features/library/itemSheets';
import { useFront } from '@/features/library/useLibraryList';
import { useStable } from '@/features/library/useStable';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';
import { Button, cardColumns, cellWidth, CoverCard, Dialog, goToTab, kindIcon, MediaRow, NameDialog, NewCard, SectionTitle, showToast, useBottomSpace } from '@/ui';

import { Favorites } from './Favorites';
import { Frame, Measured, Nothing, SavedViewContext, type SavedView } from './Frame';
import { castAt, openAt, recentLines } from './saved';
import { lostWords, useLost } from './useLost';

export function SavedScreen() {
  const [view, pick] = useState<SavedView>('playlists');
  return <SavedViewContext value={useMemo(() => ({ view, pick }), [view])}>{view === 'playlists' ? <Playlists /> : view === 'favorites' ? <Favorites /> : <Recent />}</SavedViewContext>;
}

// ---------------------------------------------------------------- playlists

const GAP = 12;
const SIDE = 16;

function Playlists() {
  const lists = useLive(() => listPlaylists(db), [], ['playlists', 'playlist_items']);
  const [naming, setNaming] = useState(false);
  const bottom = useBottomSpace();
  const cards = useMemo<(PlaylistSummary | null)[]>(() => [null, ...lists], [lists]);
  return (
    <>
      <Frame>
        {(chips) =>
          lists.length ? (
            <Measured>
              {(width, fontScale) => {
                const columns = cardColumns(width, fontScale);
                const cell = cellWidth(width - 2 * SIDE, columns, GAP);
                return (
                  <FlashList
                    key={columns}
                    testID="playlists"
                    data={cards}
                    extraData={cell}
                    numColumns={columns}
                    keyExtractor={(p) => p?.id ?? 'new'}
                    getItemType={(p) => (p ? 'card' : 'new')}
                    ListHeaderComponent={chips && <View style={{ marginHorizontal: -SIDE }}>{chips}</View>}
                    contentContainerStyle={{ paddingHorizontal: SIDE, paddingTop: 8, paddingBottom: bottom }}
                    renderItem={({ item: p, index }) => (
                      // FlashList gives every column the same share of the width: the gap is made inside it.
                      <View style={{ paddingBottom: 18, paddingLeft: ((index % columns) * GAP) / columns }}>
                        {p ? (
                          <CoverCard
                            title={p.name}
                            sub={t('counts.item', { count: p.count })}
                            uris={p.cover.map((i) => i.thumbUri)}
                            icon={kindIcon(p.cover[0]?.kind ?? 'photo')}
                            width={cell}
                            onPress={() => router.push({ pathname: '/playlist/[id]', params: { id: p.id } })}
                          />
                        ) : (
                          <NewCard label={t('saved:newPlaylist')} width={cell} onPress={() => setNaming(true)} />
                        )}
                      </View>
                    )}
                  />
                );
              }}
            </Measured>
          ) : (
            <Nothing icon="saved" title={t('saved:empty.playlists.title')} body={t('saved:empty.playlists.body')} top={chips}>
              <Button full label={t('saved:newPlaylist')} onPress={() => setNaming(true)} />
            </Nothing>
          )
        }
      </Frame>
      <NameDialog
        visible={naming}
        title={t('saved:newPlaylist')}
        confirmLabel={t('actions.create')}
        maxLength={PLAYLIST_NAME_MAX}
        check={(name) => playlistNameError(checkPlaylistName(db, name))}
        onCancel={() => setNaming(false)}
        onConfirm={(name) => {
          if (createPlaylist(db, name, [], Date.now()).ok) setNaming(false);
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------- recent

function Recent() {
  const rows = useLive(() => listRecents(db), [], ['recents']);
  const items = useMemo(() => rows.map((r) => r.item), [rows]);
  // "Today" is another day when the app comes back after midnight.
  const [now, setNow] = useState(() => Date.now());
  useFront(useCallback(() => setNow(Date.now()), []));
  const lines = useMemo(() => recentLines(rows, now), [rows, now]);
  const { lost, ifThere } = useLost(items);
  const [clearing, setClearing] = useState(false);
  const bottom = useBottomSpace();
  const placeOf = (item: MediaItem) => items.findIndex((i) => i.key === item.key);
  const sheets = useItemSheets({ onCast: (item) => castAt(items, placeOf(item), lost) });
  const press = useStable((item: MediaItem) => void ifThere(item, () => openAt(items, placeOf(item), lost)));
  const more = useStable(sheets.menu);
  return (
    <>
      <Frame>
        {(chips) =>
          rows.length ? (
            <FlashList
              testID="recent"
              data={lines}
              extraData={lost}
              keyExtractor={(l) => l.key}
              getItemType={(l) => l.type}
              ListHeaderComponent={chips}
              contentContainerStyle={{ paddingBottom: bottom }}
              renderItem={({ item: l, index }) =>
                l.type === 'day' ? (
                  <SectionTitle title={l.title} style={index ? { paddingTop: 14 } : undefined} />
                ) : (
                  <MediaRow item={l.item} sub={lostWords(lost.get(l.item.key)) ?? l.sub} dim={lost.has(l.item.key)} onPress={press} onLongPress={more} onMore={more} />
                )
              }
              ListFooterComponent={
                <View style={{ alignItems: 'center', paddingTop: 12 }}>
                  <Button kind="text" label={t('saved:recent.clear')} onPress={() => setClearing(true)} />
                </View>
              }
            />
          ) : (
            <Nothing icon="history" title={t('saved:empty.recent.title')} body={t('saved:empty.recent.body')} top={chips}>
              <Button full label={t('actions.browseLibrary')} onPress={() => goToTab('index')} />
            </Nothing>
          )
        }
      </Frame>
      {sheets.element}
      <Dialog
        visible={clearing}
        danger
        title={t('clearRecent.title')}
        body={t('clearRecent.body')}
        confirmLabel={t('actions.clear')}
        onCancel={() => setClearing(false)}
        onConfirm={() => {
          setClearing(false);
          clearRecents(db);
          showToast(t('toast.removed'));
        }}
      />
    </>
  );
}
