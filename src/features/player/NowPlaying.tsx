/**
 * S-12 "Now playing", and S-16 for photos: the same screen with other controls. What is used in the dark stays where it is in
 * every state: a message takes the place of the picture, never of a button (product.md §5 S-12, §9.3).
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { itemLine, useItemSheets } from '@/features/library/itemSheets';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { currentEntry } from '@/queue/queue';
import { router } from '@/services/router';
import { cast, useCast } from '@/state';
import { Button, Empty, goBack, goToTab, Icon, IconButton, MenuSheet, openTvPicker, SheetItem, showToast, Spinner, Stage, Txt, useLayoutInfo } from '@/ui';
import { useTvButton } from '@/ui/player';
import { useToastFloorOf } from '@/ui/toasts';

import { MediaControls } from './Controls';
import { OnPage, PageTheme } from './onPage';
import { PhotoControls } from './PhotoControls';
import { Picture } from './Picture';
import { usePullDown } from './usePullDown';

export function NowPlaying() {
  const item = useCast((s) => currentEntry(s.queue)?.item ?? null);
  return (
    <PageTheme>
      <Stage rises uri={item?.thumbUri}>{item ? <Player item={item} /> : <NoQueue />}</Stage>
    </PageTheme>
  );
}

/** From here picture and controls stand side by side: tablets on their side. */
export const sideBySide = (width: number, height: number) => width >= 600 && width > height;

function Player({ item }: { item: MediaItem }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useLayoutInfo();
  const pull = usePullDown(goBack);
  useToastFloorOf(insets.bottom + 56);
  const controls = item.kind === 'photo' ? <PhotoControls item={item} /> : <MediaControls item={item} />;
  return (
    <View testID="now-playing" style={[styles.fill, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View {...pull}>
        <Header item={item} />
      </View>
      {sideBySide(width, height) ? (
        <View style={styles.row}>
          <View {...pull} style={styles.left}>
            <Picture item={item} />
          </View>
          <ScrollView testID="controls" style={styles.right} contentContainerStyle={[styles.middle, { paddingBottom: insets.bottom + 8 }]}>
            {controls}
          </ScrollView>
        </View>
      ) : (
        <ScrollView bounces={false} contentContainerStyle={[styles.grow, { paddingBottom: insets.bottom + 8 }]}>
          <View {...pull} style={styles.grow}>
            <Picture item={item} />
          </View>
          {controls}
        </ScrollView>
      )}
    </View>
  );
}

/** ⌄ · "Casting to / Living Room TV" (a tap: S-10) · ⋯ */
function Header({ item }: { item: MediaItem }) {
  const tv = useTvButton();
  const airplay = useCast((s) => s.tv?.target.kind === 'airplay');
  const { stacked } = useLayoutInfo();
  const [menu, setMenu] = useState(false);
  const sheets = useItemSheets();
  const off = tv.phase === 'disconnected';
  return (
    <View style={styles.header}>
      <IconButton icon="down" label={t('player:s12.close')} onPress={goBack} testID="close" />
      <Pressable testID="tv" accessibilityRole="button" accessibilityLabel={tv.spoken} onPress={openTvPicker} style={({ pressed }) => [styles.tv, { opacity: pressed ? 0.6 : 1 }]}>
        {off ? null : (
          <Txt kind="micro" weight={500} color="ink2" center>
            {t(airplay ? 'player:s12.airplayTo' : 'player:s12.castingTo')}
          </Txt>
        )}
        <View style={styles.tvName}>
          {tv.waiting ? <Spinner size={14} /> : null}
          <Txt kind="label" weight={700} lines={stacked ? 2 : 1} style={styles.shrink}>
            {off ? t('player:s12.notConnected') : (tv.name ?? '')}
          </Txt>
          <Icon name="down" size={16} />
        </View>
      </Pressable>
      <IconButton icon="more" label={t('player:s12.moreOptions')} onPress={() => setMenu(true)} testID="more" />
      <OnPage>
        <MenuSheet
          visible={menu}
          onClose={() => setMenu(false)}
          head={<SheetItem item={item} sub={itemLine(item)} />}
          items={[
            { icon: 'info', label: t('menu.details'), onPress: () => sheets.details(item) },
            { icon: 'addTo', label: t('menu.addToPlaylist'), onPress: () => sheets.addToPlaylist([item]) },
            item.kind === 'video' && { icon: 'rotate', label: t('player:s12.rotate'), onPress: rotateVideo },
            { icon: 'flask', label: t('actions.testMyTv'), onPress: () => router.push('/test-tv') },
          ]}
        />
        {sheets.element}
      </OnPage>
    </View>
  );
}
function rotateVideo(): void {
  if (cast().rotate() === 'notSupported') showToast(t('player:s12.rotateOther'));
}

/** The queue was cleared while this screen was open. */
function NoQueue() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.fill, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <IconButton icon="down" label={t('player:s12.close')} onPress={goBack} testID="close" />
      </View>
      <Empty icon="queue" title={t('player:s13.empty')}>
        <Button full label={t('actions.browseLibrary')} onPress={() => goToTab('index')} />
      </Empty>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  shrink: { flexShrink: 1 },
  row: { flex: 1, flexDirection: 'row' },
  left: { flex: 1, minWidth: 0 },
  right: { flexGrow: 0, width: '46%', maxWidth: 520 },
  middle: { flexGrow: 1, justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 4 },
  tv: { flex: 1, minWidth: 0, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  tvName: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
});
