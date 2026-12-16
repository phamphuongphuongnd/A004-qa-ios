/** React side of ListLoader, albums and permission: reads again when the screen comes to the front or the app is opened. */
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';

import type { MediaKind } from '@/media/types';
import {
  askLibraryAccess, changeSelection, libraryAccess, libraryGroups, type LibraryAccess, type LibraryGroup, type LibraryGrouping, type LibraryList, type LibrarySort,
} from '@/sources/library';

import { sortGroups } from './groups';
import { ListLoader } from './listLoader';

/** Lists that were on screen lately: the chips of S-02 switch without a grey grid. */
const KEPT = 4;
const loaders = new Map<string, ListLoader>();
export function loaderFor(lists: readonly LibraryList[]): ListLoader {
  const key = JSON.stringify(lists.map((l) => [l.kind, l.sort, l.group?.by, l.group?.id, l.search]));
  const loader = loaders.get(key) ?? new ListLoader(lists);
  loaders.delete(key);
  loaders.set(key, loader);
  if (loaders.size > KEPT) loaders.delete(loaders.keys().next().value!);
  return loader;
}
/** Permission changed, "Manage": what is on screen is read again in any case. */
export const forgetLists = () => loaders.clear();

/** `look` when the screen comes to the front and when the app does. */
export function useFront(look: () => (() => void) | void): void {
  useFocusEffect(
    useCallback(() => {
      let off = look();
      const sub = AppState.addEventListener('change', (s) => {
        if (s !== 'active') return;
        off?.();
        off = look();
      });
      return () => {
        sub.remove();
        off?.();
      };
    }, [look]),
  );
}

/** `version`: another number reads the list again in any case (access of useLibraryAccess). */
export function useLibraryList(lists: readonly LibraryList[], version = 0) {
  const key = JSON.stringify(lists);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new loader for other lists or another permission only
  const loader = useMemo(() => loaderFor(JSON.parse(key) as LibraryList[]), [key, version]);
  const state = useSyncExternalStore(loader.subscribe, loader.get);
  useFront(
    useCallback(() => {
      void loader.load();
      return () => loader.stop();
    }, [loader]),
  );
  return { ...state, loader };
}

export interface GroupsState {
  status: 'loading' | 'ready' | 'failed';
  groups: readonly LibraryGroup[];
}

/** Albums, folders, artists. */
export function useLibraryGroups(kind: MediaKind, by: LibraryGrouping, sort: LibrarySort, version = 0) {
  const key = `${kind}|${by}|${version}`;
  const [got, setGot] = useState<GroupsState & { key: string }>({ key, status: 'loading', groups: [] });
  useFront(
    useCallback(() => {
      let live = true;
      libraryGroups(kind, by).then(
        (groups) => live && setGot({ key, status: 'ready', groups }),
        () => live && setGot((was) => (was.key === key && was.status === 'ready' ? was : { key, status: 'failed', groups: [] })),
      );
      return () => void (live = false);
    }, [kind, by, key]),
  );
  const groups = useMemo(() => sortGroups(got.groups, sort), [got.groups, sort]);
  return got.key === key ? { status: got.status, groups } : { status: 'loading' as const, groups: [] };
}

export interface AccessState {
  /** null = not known yet: draw the grey grid. `ask` "Allow access" · `blocked` "Open settings" · `some` "You shared 12 photos". */
  access: LibraryAccess | null;
  /** Goes up when the person allowed more or chose other photos; pass it to the two hooks above. */
  version: number;
}

/** Permission for one chip of S-02. */
export function useLibraryAccess(kind: MediaKind) {
  // Photos and videos are one question.
  const about: MediaKind = kind === 'audio' ? 'audio' : 'photo';
  const [got, setGot] = useState<AccessState & { about: MediaKind }>({ about, access: null, version: 0 });
  const take = useCallback(
    (access: LibraryAccess, changed = false) => {
      setGot((was) => {
        const news = changed || (was.about === about && was.access !== null && was.access !== access);
        if (!news && was.about === about && was.access === access) return was;
        if (news) forgetLists();
        return { about, access, version: was.version + (news ? 1 : 0) };
      });
    },
    [about],
  );
  useFront(
    useCallback(() => {
      let live = true;
      libraryAccess(about).then((a) => live && take(a), () => live && take('ask'));
      return () => void (live = false);
    }, [about, take]),
  );
  const access = got.about === about ? got.access : null;
  return {
    access,
    version: got.version,
    /** "Allow access", or "Open settings" when the system no longer asks. */
    allow: async () => {
      if (access === 'blocked') return Linking.openSettings();
      take(await askLibraryAccess(about));
    },
    /** "Manage". */
    manage: async () => {
      await changeSelection();
      take(await libraryAccess(about), true);
    },
  };
}
