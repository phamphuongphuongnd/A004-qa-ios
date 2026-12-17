/** S-03: an album or folder with its photos and videos. */
import { useLocalSearchParams } from 'expo-router';

import { t } from '@/i18n';
import { countsLine, Empty, Screen, TopBar, TvButton, useBottomSpace } from '@/ui';

import { openItem } from './actions';
import { useCardSigns } from './cardSigns';
import { MediaGrid } from './Grid';
import { groupName } from './groups';
import { Hero, PlayButtons } from './Hero';
import { useItemSheets } from './itemSheets';
import { albumLists } from './listLoader';
import { ChoosingBar, ChoosingHead } from './Choosing';
import { Failed, PictureSkeleton } from './States';
import { useLibraryAccess, useLibraryList } from './useLibraryList';
import { useSelection } from './useSelection';

export function Album() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { version } = useLibraryAccess('photo');
  const { loader, ...list } = useLibraryList(albumLists(id), version);
  const selection = useSelection(loader, list.total);
  const signs = useCardSigns();
  const sheets = useItemSheets({ onAdded: selection.clear });
  const bottom = useBottomSpace();
  const title = groupName({ by: 'folder', name: name ?? '' });

  const body = () => {
    if (list.status === 'failed') return <Failed onRetry={() => void loader.load()} />;
    if (list.status === 'loading') return <PictureSkeleton />;
    if (!list.total) return <Empty icon="image" title={t('nothingHere')} />;
    return (
      <MediaGrid
        items={list.items}
        sort="newest"
        months={false}
        signs={signs}
        selection={selection}
        onPress={(item) => void openItem(loader, item.key)}
        onEnd={() => void loader.more()}
        bottom={selection.active ? 16 : bottom}
        header={
          <>
            <Hero uri={list.items[0]?.thumbUri} icon="image" title={title} sub={countsLine(list.counts)} />
            <PlayButtons loader={loader} />
          </>
        }
      />
    );
  };
  return (
    <Screen
      under="index"
      testID="album"
      // The name is on the cover; without one (empty, loading) it stands here.
      header={selection.active ? <ChoosingHead selection={selection} /> : <TopBar title={list.status === 'ready' && list.total ? undefined : title} right={<TvButton />} />}
      footer={selection.active ? <ChoosingBar selection={selection} onAddToPlaylist={sheets.addToPlaylist} /> : undefined}
    >
      {body()}
      {sheets.element}
    </Screen>
  );
}
