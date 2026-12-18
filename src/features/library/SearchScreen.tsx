/** S-06 Search: videos, music, albums and photos of the phone by name. */
import { FlashList } from '@shopify/flash-list';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';

import { t } from '@/i18n';
import type { MediaItem, MediaKind } from '@/media/types';
import { router } from '@/services/router';
import { libraryGroups } from '@/sources/library';
import {
  Button, cellWidth, countsLine, Cover, Empty, formatClock, formatDate, goBack, Icon, IconButton, IconWell, ListSkeleton, MediaRow, MediaTile, photoColumns, Row, Screen, SearchField, SectionTitle,
  TopBar, Txt, useBackStep, useBottomSpace, useLayoutInfo,
} from '@/ui';

import { castFrom, openItem } from './actions';
import { useCardSigns } from './cardSigns';
import { MediaGrid } from './Grid';
import { groupName } from './groups';
import { useItemSheets } from './itemSheets';
import { Songs } from './Music';
import { boldParts, bothKinds, nothingFound, type Found, type FoundAlbum } from './search';
import { Failed, NoAccess, PictureSkeleton } from './States';
import { loaderFor, useLibraryAccess, useLibraryList } from './useLibraryList';
import { useSearch } from './useSearch';
import { useStable } from './useStable';

const GAP = 6;
const KIND = { videos: 'video', music: 'audio', photos: 'photo' } as const;
type Group = keyof Found;

/** "0:48 · Dec 6, 2026". */
const filmLine = (i: MediaItem) => [i.durationMs ? formatClock(i.durationMs) : '', i.modifiedAt ? formatDate(i.modifiedAt) : ''].filter(Boolean).join(' · ');
const openAlbum = (g: FoundAlbum) => router.push({ pathname: '/album/[id]', params: { id: g.id, name: g.name } });
/** The results of one kind, all of them: a tap makes them the queue. */
const resultsOf = async (kind: MediaKind, search: string) => {
  const loader = loaderFor([{ kind, search }]);
  await loader.load();
  return loader;
};

export function SearchScreen() {
  const s = useSearch();
  const [all, setAll] = useState<Group | null>(null);
  useBackStep(useIsFocused() && !!all, () => {
    setAll(null);
    return true;
  });
  if (all && s.shown) return <SeeAll group={all} search={s.shown} onBack={() => setAll(null)} />;
  return (
    <Screen
      testID="search"
      header={
        <View style={styles.head}>
          <SearchField autoFocus value={s.query} onChangeText={s.setQuery} label={t('library:s06.placeholder')} onSubmitEditing={s.keep} />
          <Button kind="text" size="sm" label={t('actions.cancel')} onPress={goBack} />
        </View>
      }
    >
      <Body s={s} onSeeAll={(g) => {
        Keyboard.dismiss();
        s.keep();
        setAll(g);
      }} />
    </Screen>
  );
}

function Body({ s, onSeeAll }: { s: ReturnType<typeof useSearch>; onSeeAll: (g: Group) => void }) {
  const { access, allow } = useLibraryAccess('photo');
  const bottom = useBottomSpace('page');
  switch (s.status) {
    case 'idle':
      return s.recent.length ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: bottom }}>
          <SectionTitle title={t('library:s06.recent')} right={<Button kind="text" size="sm" label={t('actions.clear')} onPress={s.clearRecent} />} />
          {s.recent.map((r) => (
            <Row key={r} lead={<Icon name="history" size={22} color="ink2" />} title={r} minHeight={52} onPress={() => s.setQuery(r)} right={<IconButton icon="close" size={18} color="ink2" label={t('library:s06.removeRecent', { query: r })} onPress={() => s.remove(r)} />} />
          ))}
        </ScrollView>
      ) : null;
    case 'searching':
      return <ListSkeleton />;
    case 'failed':
      return <Failed onRetry={s.retry} />;
    case 'found':
      if (!nothingFound(s.found!)) return <Results found={s.found!} search={s.shown} onOpen={s.keep} onSeeAll={onSeeAll} />;
      // Nothing found because nothing may be seen.
      if (access === 'ask' || access === 'blocked') return <NoAccess kind="photo" blocked={access === 'blocked'} onAllow={() => void allow()} />;
      return (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.grow}>
          <Empty icon="search" title={t('library:s06.nothingTitle', { query: s.shown })} body={t('library:s06.nothingBody')} />
          <NetworkNote />
        </ScrollView>
      );
  }
}

function Results({ found, search, onOpen, onSeeAll }: { found: Found; search: string; onOpen: () => void; onSeeAll: (g: Group) => void }) {
  const { width, fontScale } = useLayoutInfo();
  const bottom = useBottomSpace('page');
  const signs = useCardSigns();
  const sheets = useItemSheets({ onCast: (item) => void resultsOf(item.kind, search).then((l) => castFrom(l, item)) });
  const press = useStable((item: MediaItem) => {
    onOpen();
    void resultsOf(item.kind, search).then((l) => openItem(l, item.key));
  });
  const more = useStable(sheets.menu);
  // 3 × 2 on a phone; with very big text 2 × 3, on a tablet one row.
  const columns = Math.min(6, photoColumns(width, fontScale));
  const cell = cellWidth(width - 32, columns, GAP);
  const group = (name: Group, children: ReactNode) =>
    found[name].items.length ? (
      <View key={name} style={styles.group}>
        <SectionTitle title={t(name === 'albums' ? 'library:s02.segments.albums' : `library:s02.chips.${name}`)} right={found[name].total > found[name].items.length ? <Button kind="text" size="sm" label={t('actions.seeAll')} onPress={() => onSeeAll(name)} /> : undefined} />
        {children}
      </View>
    ) : null;
  const rows = (items: readonly MediaItem[], subOf?: (i: MediaItem) => string) =>
    items.map((i) => <MediaRow key={i.key} item={i} titleParts={boldParts(i.name, search)} sub={subOf?.(i)} busy={signs.busy === i.key} playing={signs.playing === i.key} favorite={signs.favorites.has(i.key)} progress={signs.seen.get(i.key)} onPress={press} onMore={more} />);
  return (
    <>
      <ScrollView testID="results" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: bottom }}>
        {group('videos', rows(found.videos.items, filmLine))}
        {group('music', rows(found.music.items))}
        {group('albums', found.albums.items.map((a) => <AlbumRow key={a.id} album={a} search={search} onPress={() => { onOpen(); openAlbum(a); }} />))}
        {group(
          'photos',
          <View style={styles.photos}>
            {found.photos.items.map((i) => (
              <MediaTile key={i.key} item={i} width={cell} radius={12} busy={signs.busy === i.key} playing={signs.playing === i.key} favorite={signs.favorites.has(i.key)} onPress={press} onLongPress={more} />
            ))}
          </View>,
        )}
        <NetworkNote />
      </ScrollView>
      {sheets.element}
    </>
  );
}

function AlbumRow({ album, search, onPress }: { album: FoundAlbum; search: string; onPress: () => void }) {
  return <Row lead={album.coverUri ? <Cover uris={[album.coverUri]} width={48} radius={10} /> : <IconWell icon="folder" />} title={groupName(album)} titleParts={boldParts(groupName(album), search)} sub={countsLine({ [album.kind]: album.count })} chevron onPress={onPress} />;
}

function NetworkNote() {
  return (
    <View style={styles.note}>
      <Icon name="info" size={16} color="ink2" />
      <Txt kind="caption" color="ink2" style={styles.shrink}>
        {t('library:s06.networkNote')}
      </Txt>
    </View>
  );
}

/** "See all" of one group. */
function SeeAll({ group, search, onBack }: { group: Group; search: string; onBack: () => void }) {
  const title = t(group === 'albums' ? 'library:s02.segments.albums' : `library:s02.chips.${group}`);
  return (
    <Screen narrow={group === 'music' || group === 'videos'} testID="see-all" header={<TopBar title={title} sub={`“${search}”`} onBack={onBack} />}>
      {group === 'albums' ? <AllAlbums search={search} /> : <AllItems kind={KIND[group]} search={search} />}
    </Screen>
  );
}

function AllItems({ kind, search }: { kind: MediaKind; search: string }) {
  const lists = useMemo(() => [{ kind, search }], [kind, search]);
  const { loader, ...list } = useLibraryList(lists);
  const signs = useCardSigns();
  const bottom = useBottomSpace('page');
  if (list.status === 'failed') return <Failed onRetry={() => void loader.load()} />;
  if (kind !== 'photo') return list.status === 'loading' ? <ListSkeleton /> : <Songs loader={loader} items={list.items} bottom={bottom} found={search} subOf={kind === 'video' ? filmLine : undefined} />;
  if (list.status === 'loading') return <PictureSkeleton />;
  return <MediaGrid items={list.items} sort="newest" signs={signs} onPress={(i) => void openItem(loader, i.key)} onEnd={() => void loader.more()} bottom={bottom} />;
}

function AllAlbums({ search }: { search: string }) {
  const [albums, setAlbums] = useState<FoundAlbum[] | null>(null);
  const bottom = useBottomSpace('page');
  useEffect(() => {
    let live = true;
    Promise.all([libraryGroups('photo', 'folder', search), libraryGroups('video', 'folder', search)]).then(
      ([photos, videos]) => live && setAlbums(bothKinds(photos, videos)),
      () => live && setAlbums([]),
    );
    return () => void (live = false);
  }, [search]);
  if (!albums) return <ListSkeleton />;
  return <FlashList data={albums} keyExtractor={(a) => a.id} contentContainerStyle={{ paddingBottom: bottom }} renderItem={({ item }) => <AlbumRow album={item} search={search} onPress={() => openAlbum(item)} />} />;
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 16, paddingRight: 6, paddingTop: 6, paddingBottom: 10 },
  grow: { flexGrow: 1 },
  shrink: { flexShrink: 1 },
  group: { paddingBottom: 6 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: 16 },
  note: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 24, paddingVertical: 22 },
});
