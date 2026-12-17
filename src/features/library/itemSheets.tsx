/**
 * The sheets about items that every list shares (product.md §5.0): menu "⋯", "Details", "Add to playlist".
 *
 *     const sheets = useItemSheets();
 *     <MediaRow … onMore={sheets.menu} />   …   {sheets.element}
 *
 * Drawn by the screen itself, not at the root: an iPhone opens no window from under a sheet that is open.
 */
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { addToPlaylist, checkPlaylistName, createPlaylist, db, isFavorite, listPlaylists, PLAYLIST_NAME_MAX, useLive, type PlaylistNameError } from '@/db';
import { t } from '@/i18n';
import { checkFormat } from '@/media/formatCheck';
import { probeMedia } from '@/media/probe';
import type { FormatCheck, MediaItem } from '@/media/types';
import { useCast } from '@/state';
import { addedText, Cover, IconWell, MenuSheet, NameDialog, Note, Row, Sheet, SheetItem, showToast, Txt, useCloseSheet, useLayoutInfo, type MenuItem } from '@/ui';

import { addToQueue, castItems, favorite, playNext } from './actions';
import { detailRows } from './details';
import { formatWarning } from './formatWords';
import { viewOnPhone } from './viewing';

export interface ItemSheetsOptions {
  /** "Cast" from the menu. Left out: this item alone. A list gives its own, so that the rest of it follows. */
  onCast?: (item: MediaItem) => void;
  /** "View on phone". Left out: this item alone. `null`: not in the menu (S-19 itself). */
  onView?: ((item: MediaItem) => void) | null;
  /** More lines at the end: "Remove" of a playlist or the queue. */
  more?: (item: MediaItem) => readonly (MenuItem | false | null | undefined)[];
  /** The items went into a playlist (leave the mode of choosing). */
  onAdded?: () => void;
}
type Open = { what: 'menu' | 'details'; item: MediaItem } | { what: 'playlist' | 'newPlaylist'; items: readonly MediaItem[] };

/** "Video, 2:15 · 412 MB": the line under the name in the head of a sheet. */
export function itemLine(item: MediaItem): string {
  return detailRows(item, null).flatMap((r) => (r.key === 'type' || r.key === 'size' ? [r.value] : [])).join(' · ');
}

export function useItemSheets({ onCast, onView, more, onAdded }: ItemSheetsOptions = {}) {
  const [open, setOpen] = useState<Open | null>(null);
  // What is drawn while a sheet slides away.
  const [last, setLast] = useState<Open | null>(null);
  const show = (next: Open | null) => {
    if (next) setLast(next);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const item = last && 'item' in last ? last.item : null;
  const items = last && 'items' in last ? last.items : [];
  const liked = useLive(() => !!item && isFavorite(db, item.key), [item?.key], ['favorites']);

  const added = (text: string) => {
    showToast(text);
    onAdded?.();
  };
  // A protected track can only be looked at.
  const playable = !!item && !item.locked;
  const element = (
    <>
      {item ? (
        <MenuSheet
          visible={open?.what === 'menu'}
          onClose={close}
          head={<SheetItem item={item} sub={itemLine(item)} />}
          items={[
            playable && { icon: 'tv', label: t('menu.cast'), onPress: () => (onCast ? onCast(item) : castItems([item])) },
            playable && { icon: 'playNext', label: t('menu.playNext'), onPress: () => playNext([item]) },
            playable && { icon: 'queue', label: t('menu.addToQueue'), onPress: () => addToQueue([item]) },
            playable && { icon: 'addTo', label: t('menu.addToPlaylist'), onPress: () => show({ what: 'playlist', items: [item] }) },
            playable && { icon: liked ? 'heartOn' : 'heart', label: t(liked ? 'menu.removeFavorite' : 'menu.favorite'), onPress: () => favorite(item) },
            playable && onView !== null && { icon: 'phone', label: t('menu.viewOnPhone'), onPress: () => (onView ? onView(item) : viewOnPhone([item])) },
            { icon: 'info', label: t('menu.details'), onPress: () => show({ what: 'details', item }) },
            ...(more?.(item) ?? []),
          ]}
        />
      ) : null}
      {item ? (
        <Sheet visible={open?.what === 'details'} onClose={close} title={t('menu.details')}>
          <Details key={item.key} item={item} />
        </Sheet>
      ) : null}
      <Sheet visible={open?.what === 'playlist'} onClose={close} title={t('menu.addToPlaylist')}>
        <Playlists items={items} onNew={() => show({ what: 'newPlaylist', items })} onAdded={added} />
      </Sheet>
      <NameDialog
        visible={open?.what === 'newPlaylist'}
        title={t('saved:newPlaylist')}
        confirmLabel={t('actions.create')}
        maxLength={PLAYLIST_NAME_MAX}
        check={(name) => playlistNameError(checkPlaylistName(db, name))}
        onCancel={close}
        onConfirm={(name) => {
          const made = createPlaylist(db, name, items, Date.now());
          if (!made.ok) return;
          close();
          added(addedText(made.fit, 'playlist'));
        }}
      />
    </>
  );
  return {
    /** Put it last in the screen. */
    element,
    menu: (of: MediaItem) => show({ what: 'menu', item: of }),
    details: (of: MediaItem) => show({ what: 'details', item: of }),
    addToPlaylist: (of: readonly MediaItem[]) => {
      const castable = of.filter((i) => !i.locked);
      if (castable.length) show({ what: 'playlist', items: castable });
      else if (of.length) showToast(t('toast.allProtected'));
    },
  };
}

/** S-20 and S-21 have the same field. A name over 60 letters has no words in product.md: the field stops there (`maxLength`). */
export const playlistNameError = (error: PlaylistNameError | null): string | null => (error === null ? null : t(error === 'taken' ? 'saved:name.taken' : 'saved:name.empty'));

function Playlists({ items, onNew, onAdded }: { items: readonly MediaItem[]; onNew: () => void; onAdded: (text: string) => void }) {
  const lists = useLive(() => listPlaylists(db), [], ['playlists', 'playlist_items']);
  const close = useCloseSheet();
  return (
    <>
      <Row lead={<IconWell icon="plus" tone="accent" />} title={t('saved:newPlaylist')} action onPress={() => close(onNew)} />
      {lists.map((p) => (
        <Row
          key={p.id}
          lead={<Cover uris={p.cover.map((i) => i.thumbUri)} width={48} radius={10} />}
          title={p.name}
          sub={t('counts.item', { count: p.count })}
          onPress={() => close(() => onAdded(addedText(addToPlaylist(db, p.id, items, Date.now()).fit, 'playlist')))}
        />
      ))}
    </>
  );
}

function Details({ item }: { item: MediaItem }) {
  const { stacked } = useLayoutInfo();
  const [check, setCheck] = useState<FormatCheck | null>(null);
  useEffect(() => {
    if (item.kind === 'photo') return;
    let live = true;
    // Not readable now (server off, file gone): the rest of the sheet is still right.
    probeMedia(item.uri).then((p) => live && setCheck(checkFormat(item.kind, p)), () => undefined);
    return () => void (live = false);
  }, [item]);
  const tv = useCast((s) => s.tv?.name ?? null);
  const warning = check && formatWarning(item, check, tv);
  return (
    <View style={styles.details}>
      {detailRows(item, check?.profile ?? null).map((r) => (
        <View key={r.key} accessible accessibilityLabel={`${r.label}, ${r.value}`} style={stacked ? styles.lineStacked : styles.line}>
          <Txt color="ink2" style={stacked ? undefined : styles.label}>
            {r.label}
          </Txt>
          <Txt style={styles.value}>{r.value}</Txt>
        </View>
      ))}
      {warning ? <Note tone="warning" icon="warn" text={warning.title} sub={warning.why} style={styles.note} /> : null}
      {item.mime === 'image/gif' ? <Note text={t('library:item.animated')} style={styles.note} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  details: { paddingHorizontal: 24, gap: 12, paddingBottom: 8 },
  line: { flexDirection: 'row', gap: 16 },
  lineStacked: { gap: 2 },
  label: { width: 72 },
  value: { flex: 1 },
  note: { marginHorizontal: 0 },
});
