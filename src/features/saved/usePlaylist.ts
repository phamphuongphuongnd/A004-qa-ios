/** S-21 without its look: one playlist, its order, what is lost in it, and what can be done with it. */
import { useMemo } from 'react';

import {
  checkPlaylistName, db, deletePlaylist, getPlaylist, listPlaylistItems, movePlaylistItem, removeMissingItems, removePlaylistItem, renamePlaylist, restorePlaylistItem, useLive, type PlaylistEntry,
} from '@/db';
import { castItems } from '@/features/library/actions';
import { playlistNameError } from '@/features/library/itemSheets';
import { t } from '@/i18n';
import { formatLength } from '@/ui/format';
import { showToast } from '@/ui/toasts';

import { castAt, listOf, openAt, playable } from './saved';
import { useLost } from './useLost';

export function usePlaylist(id: string) {
  const summary = useLive(() => getPlaylist(db, id), [id], ['playlists', 'playlist_items']);
  const entries = useLive(() => listPlaylistItems(db, id), [id], ['playlist_items']);
  const items = useMemo(() => entries.map((e) => e.item), [entries]);
  const { lost, ifThere } = useLost(items);
  const gone = useMemo(() => new Set(items.flatMap((i) => (lost.get(i.key) === 'gone' ? [i.key] : []))), [items, lost]);
  const loader = useMemo(() => listOf(playable(items, lost)), [items, lost]);
  const length = useMemo(() => formatLength(items.reduce((ms, i) => ms + (i.durationMs ?? 0), 0)), [items]);
  /** The list may have changed since the row was drawn. */
  const placeOf = (e: PlaylistEntry) => entries.findIndex((x) => x.id === e.id);

  return {
    /** null = there is no such playlist (any more). */
    summary,
    entries,
    /** "12 items · 48 min". */
    line: [t('counts.item', { count: entries.length }), length].filter(Boolean).join(' · '),
    lost,
    /** Rows with "File not found". Those of a server that is off are not among them: it may be on again tomorrow. */
    missing: items.filter((i) => gone.has(i.key)).length,
    /** For `PlayButtons`. */
    loader,
    open: (e: PlaylistEntry) => void ifThere(e.item, () => openAt(items, placeOf(e), lost)),
    /** "Cast" in the menu of a row. */
    castFrom: (e: PlaylistEntry) => (placeOf(e) < 0 ? void castItems([e.item]) : castAt(items, placeOf(e), lost)),
    move: (e: PlaylistEntry, to: number) => movePlaylistItem(db, id, e.id, to, Date.now()),
    remove: (e: PlaylistEntry) => {
      const removed = removePlaylistItem(db, e.id, Date.now());
      if (removed) showToast(t('toast.removed'), { label: t('actions.undo'), onPress: () => restorePlaylistItem(db, removed, Date.now()) });
    },
    removeMissing: () => {
      if (removeMissingItems(db, id, [...gone], Date.now())) showToast(t('toast.removed'));
    },
    /** For NameDialog: the words under the field, or null. */
    checkName: (name: string) => playlistNameError(checkPlaylistName(db, name, id)),
    rename: (name: string) => renamePlaylist(db, id, name, Date.now()).ok,
    destroy: () => deletePlaylist(db, id),
  };
}
