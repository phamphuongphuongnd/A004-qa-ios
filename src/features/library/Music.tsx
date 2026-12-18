/** S-04: songs, artists, albums and folders behind the chip "Music", and the page of one of them. */
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { useState, type ReactElement } from 'react';
import { View } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';
import type { LibraryGroup, LibraryGrouping, LibraryList } from '@/sources/library';
import { isIos } from '@/sources/native';
import { countsLine, Cover, Empty, formatLength, IconWell, ListSkeleton, MediaRow, Note, Row, Screen, Segmented, TopBar, TvButton, Txt, useBottomSpace, useLayoutInfo } from '@/ui';

import { castFrom, openItem } from './actions';
import { formatSigns, useCardSigns, useMightNotPlay, type CardSigns } from './cardSigns';
import { CoverGrid } from './Grid';
import { groupName } from './groups';
import { Hero, PlayButtons } from './Hero';
import { useItemSheets } from './itemSheets';
import type { ListLoader } from './listLoader';
import { boldParts } from './search';
import { CoverSkeleton, Failed, NoAccess, Nothing } from './States';
import { useLibraryAccess, useLibraryGroups, useLibraryList } from './useLibraryList';
import { useStable } from './useStable';

type View_ = 'songs' | LibraryGrouping;
const VIEWS = [['songs', 'songs'], ['artist', 'artists'], ['album', 'albums'], ['folder', 'folders']] as const satisfies readonly (readonly [View_, string])[];
/** iPhone: music has no folders there. */
const SHOWN = VIEWS.filter(([v]) => !isIos || v !== 'folder');
const SONGS: LibraryList = { kind: 'audio', sort: 'name' };

/** "214 songs · 13 h 20 min". */
const lineOf = (count: number, durationMs: number | undefined) => [countsLine({ audio: count }), formatLength(durationMs)].filter(Boolean).join(' · ');

function Song({ item, sub, found, signs, onPress, onMore }: { item: MediaItem; sub?: string; found?: string; signs: CardSigns; onPress: (i: MediaItem) => void; onMore: (i: MediaItem) => void }) {
  return <MediaRow item={item} titleParts={found ? boldParts(item.name, found) : undefined} sub={sub} busy={signs.busy === item.key} playing={signs.playing === item.key} favorite={signs.favorites.has(item.key)} warn={useMightNotPlay(item)} progress={signs.seen.get(item.key)} onPress={onPress} onLongPress={onMore} onMore={onMore} />;
}

/** Songs or films of one loader as rows; a tap plays it with the rest behind it. */
export function Songs({ loader, items, header, bottom, subOf, found }: { /** Searched for: bold in the names. */ found?: string; /** In place of "artist · length". */ subOf?: (item: MediaItem) => string; loader: ListLoader; items: readonly MediaItem[]; header?: ReactElement | null; bottom: number }) {
  const signs = useCardSigns();
  const sheets = useItemSheets({ onCast: (item) => void castFrom(loader, item) });
  const press = useStable((item: MediaItem) => void openItem(loader, item.key));
  const more = useStable(sheets.menu);
  const look = useStable(({ viewableItems }: { viewableItems: { item: MediaItem }[] }) => formatSigns.look(viewableItems.map((v) => v.item)));
  return (
    <>
      <FlashList
        testID="songs"
        data={items}
        extraData={signs}
        keyExtractor={(i) => i.key}
        renderItem={({ item }) => <Song item={item} found={found} sub={subOf?.(item)} signs={signs} onPress={press} onMore={more} />}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: bottom }}
        onEndReached={() => void loader.more()}
        onEndReachedThreshold={2}
        onViewableItemsChanged={look}
      />
      {sheets.element}
    </>
  );
}

export function Music({ head, chips }: { head: ReactElement; chips: ReactElement }) {
  const [view, setView] = useState<View_>('songs');
  const { stacked, height } = useLayoutInfo();
  const bottom = useBottomSpace();
  const { access, version, allow } = useLibraryAccess('audio');
  const { loader, ...list } = useLibraryList([SONGS], version);
  const denied = access === 'ask' || access === 'blocked';
  const some = list.status === 'ready' && list.total > 0;

  const top = (
    <>
      {chips}
      {denied ? null : <Segmented full value={view} onChange={setView} items={SHOWN.map(([value, word]) => ({ value, label: t(`library:s02.segments.${word}`) }))} />}
      {view === 'songs' && some && !denied ? (
        <>
          {isIos ? <Note text={t('library:s04.protectedNote')} style={{ marginBottom: 8 }} /> : null}
          <PlayButtons small music loader={loader} />
          <Txt kind="caption" color="ink2" style={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 4 }}>
            {lineOf(list.total, list.durationMs)}
          </Txt>
        </>
      ) : null}
    </>
  );
  const scrolls = !denied && (stacked || height < 480) && (view !== 'songs' || some);

  const body = () => {
    if (denied) return <NoAccess kind="audio" blocked={access === 'blocked'} onAllow={() => void allow()} />;
    if (view !== 'songs') return <Groups by={view} version={version} header={scrolls ? top : null} bottom={bottom} />;
    if (list.status === 'failed') return <Failed onRetry={() => void loader.load()} />;
    if (access === null || list.status === 'loading') return <ListSkeleton />;
    if (!list.total) return <Nothing word="music" icon="music" />;
    return <Songs loader={loader} items={list.items} header={scrolls ? top : null} bottom={bottom} />;
  };
  return (
    <Screen tab testID="music" header={<>{head}{scrolls ? null : top}</>}>
      {body()}
    </Screen>
  );
}

function Groups({ by, version, header, bottom }: { by: LibraryGrouping; version: number; header: ReactElement | null; bottom: number }) {
  const { status, groups } = useLibraryGroups('audio', by, 'name', version);
  if (status === 'loading') return <>{header}{by === 'album' ? <CoverSkeleton /> : <ListSkeleton />}</>;
  if (!groups.length) return <>{header}<Nothing word={by === 'album' ? 'albums' : by === 'folder' ? 'folders' : 'music'} icon="music" /></>;
  if (by === 'album') return <CoverGrid groups={groups} icon="disc" kind="audio" onPress={open} header={header} bottom={bottom} />;
  return (
    <FlashList
      testID="music-groups"
      data={groups}
      keyExtractor={(g) => g.id}
      ListHeaderComponent={header}
      contentContainerStyle={{ paddingBottom: bottom }}
      renderItem={({ item: g }) => (
        <Row lead={by === 'folder' ? <IconWell icon="folder" /> : <Cover round uris={[g.coverUri]} icon="artist" width={48} />} title={groupName(g)} sub={countsLine({ audio: g.count })} chevron onPress={() => open(g)} />
      )}
    />
  );
}
const open = (g: LibraryGroup) => router.push({ pathname: '/music/[id]', params: { id: g.id, by: g.by, name: g.name, cover: g.coverUri ?? '' } });

/** One artist, album or folder. */
export function MusicPage() {
  const { id, by = 'album', name = '', cover } = useLocalSearchParams<{ id: string; by?: LibraryGrouping; name?: string; cover?: string }>();
  const { version } = useLibraryAccess('audio');
  const { loader, ...list } = useLibraryList([{ ...SONGS, group: { by, id } }], version);
  const bottom = useBottomSpace();
  const title = groupName({ by, name });
  const body = () => {
    if (list.status === 'failed') return <Failed onRetry={() => void loader.load()} />;
    if (list.status === 'loading') return <ListSkeleton />;
    if (!list.total) return <Empty icon="music" title={t('nothingHere')} />;
    return (
      <Songs
        loader={loader}
        items={list.items}
        bottom={bottom}
        header={
          <View>
            <Hero uri={cover || undefined} icon={by === 'artist' ? 'artist' : by === 'folder' ? 'folder' : 'disc'} title={title} sub={lineOf(list.total, list.durationMs)} />
            <PlayButtons music loader={loader} />
          </View>
        }
      />
    );
  };
  return (
    <Screen narrow under="index" testID="music-page" header={<TopBar title={list.status === 'ready' && list.total ? undefined : title} right={<TvButton />} />}>
      {body()}
    </Screen>
  );
}
