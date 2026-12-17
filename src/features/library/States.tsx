/** In place of the pictures: loading, no permission, nothing there, no answer. They scroll: with big text they are taller than the room. */
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import type { MediaKind } from '@/media/types';
import { Button, cardColumns, cellWidth, Empty, GridSkeleton, photoColumns, Skeleton, useBottomSpace, useLayoutInfo } from '@/ui';

import { openFiles } from './actions';

function Scrolled({ children }: { children: ReactNode }) {
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: useBottomSpace() }} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export function PictureSkeleton() {
  const { width, fontScale } = useLayoutInfo();
  return <GridSkeleton columns={photoColumns(width, fontScale)} width={width} />;
}

export function CoverSkeleton() {
  const { width, fontScale } = useLayoutInfo();
  const columns = cardColumns(width, fontScale);
  const cell = cellWidth(width - 32, columns, 12);
  return (
    <View accessible accessibilityLabel={t('a11y.loading')} style={styles.covers}>
      {Array.from({ length: columns * 3 }, (_, i) => (
        <View key={i} style={{ width: cell, gap: 8 }}>
          <Skeleton height={cell} radius={20} />
          <Skeleton width="70%" height={14} />
        </View>
      ))}
    </View>
  );
}

/** "TVBeam can't see your photos": explains, then asks. `blocked`: the system no longer asks, only Settings helps. */
export function NoAccess({ kind, blocked, onAllow }: { kind: MediaKind; blocked: boolean; onAllow: () => void }) {
  const word = kind === 'photo' ? 'photos' : kind === 'video' ? 'videos' : 'music';
  return (
    <Scrolled>
      <Empty icon="lock" title={t(`library:s02.noAccess.${word}`)} body={t(kind === 'audio' ? 'library:s02.noAccess.musicBody' : 'library:s02.noAccess.body')}>
        <Button full label={t(blocked ? 'actions.openSettings' : 'actions.allowAccess')} onPress={onAllow} />
        <Button full kind="secondary" label={t('actions.openFromFiles')} onPress={() => void openFiles()} />
      </Empty>
    </Scrolled>
  );
}

/** "No photos on this phone". */
export function Nothing({ word, icon }: { word: 'photos' | 'videos' | 'music' | 'albums' | 'folders'; icon: 'image' | 'film' | 'music' | 'folder' }) {
  return (
    <Scrolled>
      <Empty icon={icon} title={t(`library:s02.empty.${word}`)}>
        <Button full label={t('actions.openFromFiles')} onPress={() => void openFiles()} />
      </Empty>
    </Scrolled>
  );
}

/** The phone's library did not answer. */
export function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <Scrolled>
      <Empty icon="warn" tone="error" title={t('crash.title')}>
        <Button full label={t('actions.tryAgain')} onPress={onRetry} />
      </Empty>
    </Scrolled>
  );
}

const styles = StyleSheet.create({ covers: { flex: 1, overflow: 'hidden', flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 24, paddingHorizontal: 16, paddingTop: 4 } });
