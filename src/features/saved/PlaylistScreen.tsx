/** S-21: one playlist. */
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PLAYLIST_NAME_MAX, type PlaylistEntry } from '@/db';
import { useCardSigns } from '@/features/library/cardSigns';
import { PlayButtons } from '@/features/library/Hero';
import { useItemSheets } from '@/features/library/itemSheets';
import { t } from '@/i18n';
import { Button, Cover, Dialog, goBack, goToTab, IconButton, kindIcon, MenuSheet, NameDialog, Note, Screen, TopBar, TvButton, Txt, useLayoutInfo } from '@/ui';

import { Nothing } from './Frame';
import { SortList } from './SortList';
import { usePlaylist } from './usePlaylist';

type Ask = 'menu' | 'rename' | 'delete' | null;

export function PlaylistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePlaylist(id);
  const { playing } = useCardSigns();
  const { stacked, width } = useLayoutInfo();
  const [ask, setAsk] = useState<Ask>(null);
  const close = () => setAsk(null);
  // The same file may be in the list twice: the menu is about this row, not about the file.
  const [row, setRow] = useState<PlaylistEntry | null>(null);
  const place = row ? p.entries.findIndex((e) => e.id === row.id) : -1;
  const sheets = useItemSheets({
    onCast: () => row && p.castFrom(row),
    more: () =>
      row && place >= 0
        ? [
            place > 0 && { icon: 'up', label: t('menu.moveUp'), onPress: () => p.move(row, place - 1) },
            place < p.entries.length - 1 && { icon: 'down', label: t('menu.moveDown'), onPress: () => p.move(row, place + 1) },
            { icon: 'trash', label: t('actions.remove'), danger: true, onPress: () => p.remove(row) },
          ]
        : [],
  });
  const menu = (e: PlaylistEntry) => {
    setRow(e);
    sheets.menu(e.item);
  };

  const { summary } = p;
  if (!summary) return <Screen under="saved" header={<TopBar right={<TvButton />} />} testID="playlist" />;
  const under = stacked || width < 340;
  const head = (
    <View style={[styles.head, under && styles.headUnder]}>
      <Cover uris={summary.cover.map((i) => i.thumbUri)} icon={kindIcon(summary.cover[0]?.kind ?? 'photo')} width={120} />
      <View style={under ? undefined : styles.texts}>
        <Txt kind="titleLg" lines={4} heading style={styles.name}>
          {summary.name}
        </Txt>
        <Txt kind="label" nums color="ink2" style={styles.line}>
          {p.line}
        </Txt>
      </View>
    </View>
  );
  return (
    <>
      <Screen
        under="saved"
        testID="playlist"
        header={
          <TopBar
            right={
              <>
                <TvButton />
                <IconButton icon="moreV" size={22} label={t('a11y.moreFor', { name: summary.name })} onPress={() => setAsk('menu')} testID="more" />
              </>
            }
          />
        }
      >
        {p.entries.length ? (
          <SortList
            entries={p.entries}
            lost={p.lost}
            playing={playing}
            onOpen={p.open}
            onMenu={menu}
            onRemove={p.remove}
            onMove={p.move}
            header={
              <>
                {head}
                <PlayButtons loader={p.loader} />
                {p.missing ? (
                  <Note
                    live
                    tone="warning"
                    icon="warn"
                    text={t('saved:playlist.missing', { count: p.missing })}
                    action={<Button kind="plain" size="sm" label={t('actions.remove')} a11yLabel={t('saved:playlist.removeMissing')} onPress={p.removeMissing} />}
                    style={styles.note}
                  />
                ) : null}
              </>
            }
          />
        ) : (
          <Nothing icon="queue" title={t('nothingHere')} top={head}>
            <Button full label={t('actions.browseLibrary')} onPress={() => goToTab('index')} />
          </Nothing>
        )}
      </Screen>
      {sheets.element}
      <MenuSheet
        visible={ask === 'menu'}
        onClose={() => setAsk((a) => (a === 'menu' ? null : a))}
        title={summary.name}
        items={[
          { icon: 'pencil', label: t('actions.rename'), onPress: () => setAsk('rename') },
          p.missing > 0 && { icon: 'warn', label: t('saved:playlist.removeMissing'), onPress: p.removeMissing },
          { icon: 'trash', label: t('saved:playlist.delete'), danger: true, onPress: () => setAsk('delete') },
        ]}
      />
      <NameDialog
        visible={ask === 'rename'}
        title={t('actions.rename')}
        confirmLabel={t('actions.save')}
        initial={summary.name}
        maxLength={PLAYLIST_NAME_MAX}
        check={p.checkName}
        onCancel={close}
        onConfirm={(name) => {
          if (p.rename(name)) close();
        }}
      />
      <Dialog
        visible={ask === 'delete'}
        danger
        title={t('saved:playlist.deleteTitle', { name: summary.name })}
        body={t('saved:playlist.deleteBody')}
        confirmLabel={t('actions.delete')}
        onCancel={close}
        onConfirm={() => {
          close();
          goBack();
          p.destroy();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingTop: 4 },
  headUnder: { flexDirection: 'column', alignItems: 'flex-start', gap: 12 },
  texts: { flex: 1, minWidth: 0 },
  name: { fontSize: 26, lineHeight: 32 },
  line: { marginTop: 2 },
  note: { marginBottom: 8 },
});
