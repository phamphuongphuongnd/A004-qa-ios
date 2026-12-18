/** "Choose music" for a slideshow (S-15, S-16): songs of this phone, one or several, or one playlist. Nothing chosen = no music. */
import { FlashList } from '@shopify/flash-list';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { db, listPlaylistItems, listPlaylists, useLive } from '@/db';
import { Failed, NoAccess, Nothing } from '@/features/library/States';
import { useLibraryAccess, useLibraryList } from '@/features/library/useLibraryList';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import type { LibraryList } from '@/sources/library';
import { Button, Empty, Footer, goBack, ListSkeleton, Note, OptionRow, Screen, Segmented, subtitleOf, TopBar, useBottomSpace } from '@/ui';

import { musicName, musicRequest, tracksOf, type ChosenMusic } from './music';

const SONGS: LibraryList = { kind: 'audio', sort: 'name' };

export function MusicPicker() {
  const [request] = useState(musicRequest);
  const [view, setView] = useState<'songs' | 'playlists'>(request?.chosen?.playlist ? 'playlists' : 'songs');
  const [chosen, setChosen] = useState<ChosenMusic | null>(request?.chosen ?? null);
  useEffect(() => {
    if (!request) goBack();
  }, [request]);
  const done = () => {
    goBack();
    request?.done(chosen?.items.length ? chosen : null);
  };
  return (
    <Screen
      narrow
      header={<TopBar title={t('player:s15.chooseMusic')} sub={chosen?.items.length ? musicName(chosen) : undefined} />}
      footer={
        <Footer line>
          <Button full label={t('actions.done')} onPress={done} />
        </Footer>
      }
    >
      <Segmented full value={view} onChange={setView} items={[{ value: 'songs', label: t('player:s15.songs') }, { value: 'playlists', label: t('player:s15.playlists') }]} />
      {view === 'songs' ? <Songs chosen={chosen} onChange={setChosen} /> : <Playlists chosen={chosen} onChange={setChosen} />}
    </Screen>
  );
}

interface ListProps {
  chosen: ChosenMusic | null;
  onChange: (m: ChosenMusic | null) => void;
}

/** In the order they were ticked: that is the order they play in. */
function Songs({ chosen, onChange }: ListProps) {
  const { access, version, allow } = useLibraryAccess('audio');
  const { loader, ...list } = useLibraryList([SONGS], version);
  const bottom = useBottomSpace('footer');
  const items = useMemo(() => tracksOf(list.items), [list.items]);
  const ticked = chosen && !chosen.playlist ? chosen.items : [];
  const keys = new Set(ticked.map((i) => i.key));
  const toggle = (item: MediaItem) => onChange({ items: keys.has(item.key) ? ticked.filter((i) => i.key !== item.key) : [...ticked, item] });

  if (access === 'ask' || access === 'blocked') return <NoAccess kind="audio" blocked={access === 'blocked'} onAllow={() => void allow()} />;
  if (list.status === 'failed') return <Failed onRetry={() => void loader.load()} />;
  if (access === null || list.status === 'loading') return <ListSkeleton />;
  if (!items.length) return <Nothing word="music" icon="music" />;
  return (
    <FlashList
      testID="songs"
      data={items}
      extraData={chosen}
      keyExtractor={(i) => i.key}
      renderItem={({ item }) => <OptionRow mark="box" label={item.name} sub={subtitleOf(item)} selected={keys.has(item.key)} onPress={() => toggle(item)} />}
      contentContainerStyle={{ paddingBottom: bottom }}
      onEndReached={() => void loader.more()}
      onEndReachedThreshold={2}
    />
  );
}

/** Only those with something in them that this phone can play. */
function Playlists({ chosen, onChange }: ListProps) {
  const bottom = useBottomSpace('footer');
  const lists = useLive(
    () => listPlaylists(db).flatMap((p) => {
      const items = p.count ? tracksOf(listPlaylistItems(db, p.id).map((e) => e.item)) : [];
      return items.length ? [{ id: p.id, name: p.name, items }] : [];
    }),
    [],
    ['playlists', 'playlist_items'],
  );
  if (!lists.length) return <Empty icon="music" title={t('saved:empty.playlists.title')} />;
  return (
    <FlashList
      testID="playlists"
      data={lists}
      extraData={chosen}
      keyExtractor={(p) => p.id}
      ListHeaderComponent={
        <View style={{ paddingVertical: 8 }}>
          <Note text={t('player:s15.playlistNote')} />
        </View>
      }
      renderItem={({ item: p }) => {
        const on = chosen?.playlist?.id === p.id;
        return <OptionRow mark="radio" label={p.name} sub={t('counts.song', { count: p.items.length })} selected={on} onPress={() => onChange(on ? null : { items: p.items, playlist: { id: p.id, name: p.name } })} />;
      }}
      contentContainerStyle={{ paddingBottom: bottom }}
    />
  );
}
