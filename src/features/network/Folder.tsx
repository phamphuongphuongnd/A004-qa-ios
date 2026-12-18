/** S-08: one folder of a media server or of a network folder. Every folder is a page of its own, so Back goes one up. */
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useSyncExternalStore, type ComponentRef, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { db, getNetworkFolder, useLive } from '@/db';
import { castFrom, castList, openItem } from '@/features/library/actions';
import { useCardSigns, type CardSigns } from '@/features/library/cardSigns';
import { useItemSheets } from '@/features/library/itemSheets';
import { useBusy } from '@/features/library/useBusy';
import { useStable } from '@/features/library/useStable';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';
import { Button, Empty, formatClock, formatSize, goBack, Icon, IconWell, ListSkeleton, MediaRow, Row, Screen, TopBar, TvButton, Txt, useBottomSpace } from '@/ui';

import { FolderList, serverSource, showing, smbSource, type FolderState, type Step, type SubFolder } from './folderList';
import { serverOf } from './servers';

type Params = { server?: string; folder?: string; path?: string };
/** Opens a subfolder, or the root of a place: `path` = the steps from the root. */
const open = (place: Omit<Params, 'path'>, path: readonly Step[]) => router.push({ pathname: '/network/folder', params: { ...place, path: JSON.stringify(path) } });
const stepsOf = (path: string | undefined): Step[] => (path ? (JSON.parse(path) as Step[]) : []);

function usePlace({ server: serverId, folder: folderId, path }: Params) {
  const row = useLive(() => (folderId ? getNetworkFolder(db, folderId) : null), [folderId], ['network_folders']);
  const steps = useMemo(() => stepsOf(path), [path]);
  const server = serverId ? serverOf(serverId) : null;
  const there = !!server || !!row;
  const list = useMemo(() => {
    if (!there) return null;
    const step = steps.at(-1) ?? null;
    // By its id: a search going on in S-07 makes a new object of the same server.
    if (serverId) return new FolderList(serverSource(serverOf(serverId)!), step);
    // Read at every page: another name does not read the folder again, another address is told by S-09 (`networkFolderChanged`).
    return new FolderList({ page: (...a) => smbSource(getNetworkFolder(db, folderId!)!).page(...a) }, step);
  }, [there, serverId, folderId, steps]);
  useEffect(() => {
    if (!list) return;
    const off = showing(list, folderId ?? null);
    void list.load();
    return () => {
      off();
      list.close();
    };
  }, [list, folderId]);
  return { list, steps, name: server?.name ?? row?.name ?? '' };
}

const NONE: FolderState = { status: 'failed', items: [], folders: [], total: 0, counts: {}, durationMs: undefined, complete: true, error: 'notFound' };
const never = () => () => undefined;

export function Folder() {
  const { server, folder, path } = useLocalSearchParams<Params>();
  const place = useMemo(() => (server ? { server } : { folder }), [server, folder]);
  const { list, steps, name } = usePlace({ server, folder, path });
  const state = useSyncExternalStore(list?.subscribe ?? never, list?.get ?? (() => NONE));
  const crumbs = (
    <Crumbs
      names={[name, ...steps.map((s) => s.name)]}
      // The pages above are still there underneath.
      onPress={(at) => router.dismiss(steps.length - at)}
    />
  );
  const body = () => {
    if (state.status === 'loading') return <ListSkeleton />;
    if (state.status === 'failed' || !list) return <Trouble error={state.error} name={name} inside={steps.length > 0} folderId={folder} onRetry={() => void list?.load()} />;
    if (!state.folders.length && !state.items.length) return <Scrolled><Empty icon="folder" title={t('library:s08.empty')} /></Scrolled>;
    return <Entries list={list} state={state} onOpen={(f) => open(place, [...steps, { id: f.id, name: f.name }])} />;
  };
  return (
    <Screen narrow under="index" testID="network-folder" header={<><TopBar title="" right={<TvButton />} />{crumbs}</>}>
      {body()}
    </Screen>
  );
}

/** "Home NAS › Movies › 2025". A long path shows its end; the rest is a swipe away. */
function Crumbs({ names, onPress }: { names: readonly string[]; onPress: (at: number) => void }) {
  const line = useRef<ComponentRef<typeof ScrollView>>(null);
  return (
    <View>
      <ScrollView ref={line} horizontal showsHorizontalScrollIndicator={false} onContentSizeChange={() => line.current?.scrollToEnd({ animated: false })} contentContainerStyle={styles.crumbs}>
        {names.map((name, at) =>
          at === names.length - 1 ? (
            <View key={at} style={styles.crumb}>
              <Txt weight={600} heading>
                {name}
              </Txt>
            </View>
          ) : (
            <Pressable key={at} accessibilityRole="button" accessibilityLabel={name} onPress={() => onPress(at)} style={({ pressed }) => [styles.crumb, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt weight={600} color="ink2">
                {name}
              </Txt>
              <Icon name="right" size={16} color="ink3" />
            </Pressable>
          ),
        )}
      </ScrollView>
    </View>
  );
}

type Entry = { folder: SubFolder } | { item: MediaItem };

function Entries({ list, state, onOpen }: { list: FolderList; state: FolderState; onOpen: (f: SubFolder) => void }) {
  const signs = useCardSigns();
  const sheets = useItemSheets({ onCast: (item) => void castFrom(list, item) });
  const [busy, run] = useBusy<'all'>();
  const press = useStable((item: MediaItem) => void openItem(list, item.key));
  const more = useStable(sheets.menu);
  const enter = useStable(onOpen);
  const { folders, items } = state;
  const entries = useMemo((): Entry[] => [...folders.map((folder) => ({ folder })), ...items.map((item) => ({ item }))], [folders, items]);
  return (
    <>
      <FlashList
        testID="network-entries"
        data={entries}
        extraData={signs}
        keyExtractor={(e) => ('folder' in e ? `folder:${e.folder.id}` : e.item.key)}
        getItemType={(e) => ('folder' in e ? 'folder' : 'item')}
        renderItem={({ item: e }) => ('folder' in e ? <FolderRow folder={e.folder} onPress={enter} /> : <FileRow item={e.item} signs={signs} onPress={press} onMore={more} />)}
        ListHeaderComponent={
          items.length ? (
            <View style={styles.all}>
              <Button full align="start" kind="secondary" icon="tv" label={t('actions.castAll')} busy={busy === 'all'} onPress={() => run('all', () => castList(list))} />
            </View>
          ) : null
        }
        contentContainerStyle={{ paddingBottom: useBottomSpace() }}
        onEndReached={() => void list.more()}
        onEndReachedThreshold={1}
      />
      {sheets.element}
    </>
  );
}

const FolderRow = ({ folder, onPress }: { folder: SubFolder; onPress: (f: SubFolder) => void }) => (
  <Row lead={<IconWell icon="folder" />} title={folder.name} sub={folder.count === undefined ? undefined : t('counts.item', { count: folder.count })} chevron onPress={() => onPress(folder)} />
);

/** "4.5 GB · 48:05". */
const FileRow = ({ item, signs, onPress, onMore }: { item: MediaItem; signs: CardSigns; onPress: (i: MediaItem) => void; onMore: (i: MediaItem) => void }) => (
  <MediaRow
    item={item}
    wide={item.kind === 'video'}
    sub={[formatSize(item.sizeBytes), item.durationMs ? formatClock(item.durationMs) : ''].filter(Boolean).join(' · ')}
    playing={signs.playing === item.key}
    favorite={signs.favorites.has(item.key)}
    progress={signs.seen.get(item.key)}
    onPress={onPress}
    onLongPress={onMore}
    onMore={onMore}
  />
);

/** Why the folder cannot be shown, and what helps. `folderId`: a network folder, whose way in can be corrected (S-09). */
function Trouble({ error, name, inside, folderId, onRetry }: { error: FolderState['error']; name: string; inside: boolean; folderId?: string; onRetry: () => void }) {
  const retry = <Button full label={t('actions.tryAgain')} onPress={onRetry} />;
  const edit = (text: string) => (
    <Empty icon="warn" tone="error" title={text}>
      <Button full label={t('actions.edit')} onPress={() => router.push({ pathname: '/network/add', params: { id: folderId } })} />
    </Empty>
  );
  const what = () => {
    if (error === 'unreachable') return <Empty icon="warn" tone="error" title={t('library:s08.offlineTitle', { name })} body={t('library:s08.offlineBody')}>{retry}</Empty>;
    if (folderId && name) {
      if (error === 'signIn') return edit(t('library:s09.errSignIn'));
      if (error === 'noAccess') return edit(t('library:s09.errAccess'));
      // The folder that was added is gone, not one inside it.
      if (error === 'shareMissing' || (error === 'notFound' && !inside)) return edit(t('library:s09.errShareMissing'));
    }
    if (error === 'notFound') return <Empty icon="folder" title={t('library:s08.gone')}><Button full label={t('actions.goBack')} onPress={goBack} /></Empty>;
    return <Empty icon="warn" tone="error" title={t('crash.title')}>{retry}</Empty>;
  };
  return <Scrolled>{what()}</Scrolled>;
}

/** With big text these are taller than the room. */
function Scrolled({ children }: { children: ReactNode }) {
  return <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: useBottomSpace() }}>{children}</ScrollView>;
}

const styles = StyleSheet.create({
  crumbs: { paddingHorizontal: 14, flexGrow: 1 },
  crumb: { flexDirection: 'row', alignItems: 'center', minHeight: 48, minWidth: 48, gap: 4, paddingHorizontal: 6 },
  all: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
});
