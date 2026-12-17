/** Top and bottom of a screen while several items are being chosen (S-02, S-03). */
import { View } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { Button, SelectionBar, TopBar } from '@/ui';

import { addToQueue, castMany, favoriteMany } from './actions';
import type { useSelection } from './useSelection';

type Selection = ReturnType<typeof useSelection>;

/** "✕ 3 selected … Select all". `high`: as high as the title of a tab, so that the grid does not move. */
export function ChoosingHead({ selection, high }: { selection: Selection; high?: boolean }) {
  return (
    <View style={high && { minHeight: 60, justifyContent: 'center' }}>
      <TopBar
        icon="close"
        backLabel={t('a11y.cancelSelection')}
        onBack={selection.clear}
        title={t('selection.count', { count: selection.count })}
        right={<Button kind="text" size="sm" label={t('actions.selectAll')} onPress={selection.selectAll} />}
      />
    </View>
  );
}

export function ChoosingBar({ selection, onAddToPlaylist }: { selection: Selection; onAddToPlaylist: (items: readonly MediaItem[]) => void }) {
  return (
    <SelectionBar
      onCast={() => void selection.finish(castMany)}
      actions={[
        { icon: 'queue', label: t('menu.addToQueue'), onPress: () => void selection.finish(addToQueue) },
        { icon: 'plus', label: t('menu.addToPlaylist'), onPress: () => void selection.peek(onAddToPlaylist) },
        { icon: 'heart', label: t('menu.favorite'), onPress: () => void selection.finish(favoriteMany) },
      ]}
    />
  );
}
