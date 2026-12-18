/** S-02 Library: photos, videos, music and network in one tab, all or by album. */
import { useState, type ReactElement } from 'react';

import { NetworkPane } from '@/features/network/NetworkPane';
import { t } from '@/i18n';
import { router } from '@/services/router';
import type { LibraryGroup, LibrarySort } from '@/sources/library';
import {
  Button, Chips, ChoiceSheet, FilterRow, IconButton, Note, openTvPicker, PickButton, Screen, Segmented, TabHeader, useBottomSpace, useHideTabBar, useLayoutInfo,
} from '@/ui';

import { openFiles, openItem } from './actions';
import { useCardSigns } from './cardSigns';
import { ChoosingBar, ChoosingHead } from './Choosing';
import { CoverGrid, MediaGrid } from './Grid';
import { useItemSheets } from './itemSheets';
import { Music } from './Music';
import { remembered, type LibrarySource } from './remembered';
import { CoverSkeleton, Failed, NoAccess, Nothing, PictureSkeleton } from './States';
import { useLibraryAccess, useLibraryGroups, useLibraryList } from './useLibraryList';
import { useReconnectStrip } from './useReconnect';
import { useSelection } from './useSelection';

const SOURCES: readonly LibrarySource[] = ['photos', 'videos', 'music', 'network'];
const SORTS: readonly LibrarySort[] = ['newest', 'oldest', 'name', 'largest'];
/** A phone on its side: chips and filters scroll away with the pictures. */
const LOW = 480;

export function Library() {
  const [source, setSource] = useState(remembered.source);
  const pick = (next: LibrarySource) => {
    remembered.setSource(next);
    setSource(next);
  };
  const chips = <Chips value={source} onChange={pick} items={SOURCES.map((value) => ({ value, label: t(`library:s02.chips.${value}`) }))} />;
  if (source === 'music') return <Music head={<Head />} chips={chips} />;
  if (source === 'network') {
    return (
      <Screen tab narrow header={<><Head />{chips}</>}>
        <NetworkPane />
      </Screen>
    );
  }
  return <Pictures key={source} kind={source === 'photos' ? 'photo' : 'video'} source={source} chips={chips} />;
}

/** Title, magnifier, TV button, and the strip "Reconnect to …". */
export function Head() {
  const strip = useReconnectStrip();
  const reconnect = async () => {
    // S-10 says what is wrong and offers the other TVs.
    if ((await strip.reconnect()) === 'failed') openTvPicker();
  };
  return (
    <>
      <TabHeader title={t('tabs.library')} actions={<IconButton icon="search" label={t('a11y.search')} onPress={() => router.push('/search')} />} />
      {strip.tv ? (
        <Note
          tone="card"
          icon="tv"
          text={t('library:s02.reconnect', { tv: strip.tv })}
          style={{ marginTop: 4, marginBottom: 8 }}
          action={
            <>
              <Button kind="soft" size="sm" label={t('actions.reconnect')} onPress={() => void reconnect()} />
              <IconButton icon="close" size={20} label={t('actions.close')} onPress={strip.close} />
            </>
          }
        />
      ) : null}
    </>
  );
}

function Pictures({ kind, source, chips }: { kind: 'photo' | 'video'; source: 'photos' | 'videos'; chips: ReactElement }) {
  const [view, setView] = useState<'all' | 'groups'>('all');
  const [sort, setSort] = useState<LibrarySort>('newest');
  const [sorting, setSorting] = useState(false);
  const { stacked, height } = useLayoutInfo();
  const bottom = useBottomSpace();

  const { access, version, allow, manage } = useLibraryAccess(kind);
  const { loader, ...list } = useLibraryList([{ kind, sort }], version);
  const selection = useSelection(loader, list.total);
  const signs = useCardSigns();
  const sheets = useItemSheets({ onAdded: selection.clear });
  useHideTabBar(selection.active);

  const groupWord = source === 'photos' ? ('albums' as const) : ('folders' as const);
  const seen = access === 'all' || access === 'some';
  const top = (
    <>
      {chips}
      {access === 'ask' || access === 'blocked' ? null : (
        <FilterRow
          left={
            <Segmented
              value={view}
              onChange={(v) => {
                selection.clear();
                setView(v);
              }}
              items={[{ value: 'all', label: t('library:s02.segments.all') }, { value: 'groups', label: t(`library:s02.segments.${groupWord}`) }]}
            />
          }
          right={
            <>
              <PickButton label={t(`library:s02.sort.${sort}`)} a11yLabel={`${t('library:s02.sort.label')}: ${t(`library:s02.sort.${sort}`)}`} onPress={() => setSorting(true)} />
              <IconButton icon="folderOpen" size={22} label={t('actions.openFromFiles')} onPress={() => void openFiles()} />
            </>
          }
        />
      )}
      {access === 'some' && list.status === 'ready' ? (
        <Note
          icon="info"
          text={t(`library:s02.partial.${kind}`, { count: list.total })}
          style={{ marginBottom: 8 }}
          action={<Button kind="plain" size="sm" label={t('actions.manage')} onPress={() => void manage()} />}
        />
      ) : null}
    </>
  );
  const scrolls = stacked || height < LOW;

  const body = () => {
    if (access !== null && !seen) return <NoAccess kind={kind} blocked={access === 'blocked'} onAllow={() => void allow()} />;
    if (view === 'groups') {
      return <Groups kind={kind} word={groupWord} sort={sort} version={version} header={scrolls ? top : null} bottom={bottom} />;
    }
    if (list.status === 'failed') return <Failed onRetry={() => void loader.load()} />;
    if (access === null || list.status === 'loading') return <PictureSkeleton />;
    if (!list.total) return <Nothing word={source} icon={kind === 'photo' ? 'image' : 'film'} />;
    return (
      <MediaGrid
        // Another order starts at its top.
        key={sort}
        items={list.items}
        sort={sort}
        signs={signs}
        selection={selection}
        onPress={(item) => void openItem(loader, item.key)}
        onEnd={() => void loader.more()}
        header={scrolls ? top : null}
        bottom={selection.active ? 16 : bottom}
      />
    );
  };
  // Without a grid there is nothing that could scroll the chips away.
  const inGrid = scrolls && seen && (view === 'groups' || (list.status === 'ready' && list.total > 0));

  return (
    <Screen
      tab
      testID="library"
      header={
        <>
          {selection.active ? <ChoosingHead selection={selection} high /> : <Head />}
          {inGrid ? null : top}
        </>
      }
      footer={selection.active ? <ChoosingBar selection={selection} onAddToPlaylist={sheets.addToPlaylist} /> : undefined}
    >
      {body()}
      <ChoiceSheet visible={sorting} onClose={() => setSorting(false)} title={t('library:s02.sort.label')} value={sort} onChange={setSort} options={SORTS.map((value) => ({ value, label: t(`library:s02.sort.${value}`) }))} />
      {sheets.element}
    </Screen>
  );
}

interface GroupsProps {
  kind: 'photo' | 'video';
  word: 'albums' | 'folders';
  sort: LibrarySort;
  version: number;
  header: ReactElement | null;
  bottom: number;
}
function Groups({ kind, word, sort, version, header, bottom }: GroupsProps) {
  const { status, groups } = useLibraryGroups(kind, 'folder', sort, version);
  if (status === 'loading') return <>{header}<CoverSkeleton /></>;
  if (!groups.length) return <>{header}<Nothing word={word} icon="folder" /></>;
  return <CoverGrid groups={groups} icon="folder" kind={kind} onPress={openGroup} header={header} bottom={bottom} />;
}
const openGroup = (g: LibraryGroup) => router.push({ pathname: '/album/[id]', params: { id: g.id, name: g.name } });
