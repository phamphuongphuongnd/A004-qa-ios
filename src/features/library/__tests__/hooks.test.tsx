/** The hooks as a screen uses them, with the real cast controller and database, a fake phone library of 5,000 photos. */
import { act, useEffect } from 'react';
import { AppState, BackHandler, Linking } from 'react-native';

import { addFavorites, db, isFavorite, listFavorites } from '@/db';
import type { MediaItem } from '@/media/types';
import { noHost, noMedia, noMusic, noNetwork, noServer } from '@/startup/spares';
import { cast, initCast, systemClock, type CastSnapshot } from '@/state';
import { draw } from '@/ui/testing';
import { hideToast, toasts } from '@/ui/toasts';
import { closeTvPicker, useTvPickerOpen } from '@/ui/tvPicker';

import { addToQueue, castMany, favorite, favoriteMany, openFiles, openItem, playNext } from '../actions';
import { FormatSigns } from '../cardSigns';
import { ListLoader } from '../listLoader';
import { doneWithShared, listenForShares, useShared } from '../shared';
import { forgetLists, useLibraryAccess, useLibraryGroups, useLibraryList } from '../useLibraryList';
import { useOnboarding } from '../useOnboarding';
import { usePreview } from '../usePreview';
import { useReconnectStrip } from '../useReconnect';
import { useSearch } from '../useSearch';
import { useSelection } from '../useSelection';
import { useSlideshowItems, viewingNow } from '../viewing';

const mockRouter = { push: jest.fn(), replace: jest.fn() };
jest.mock('@/services/router', () => ({ router: { push: (to: string) => mockRouter.push(to), replace: (to: string) => mockRouter.replace(to) } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true };
});
jest.mock('@/db', () => {
  const { makeTestDb } = jest.requireActual('@/db/testing/testDb') as typeof import('@/db/testing/testDb');
  return {
    db: makeTestDb(),
    ...jest.requireActual('@/db/repos/favorites'), ...jest.requireActual('@/db/repos/devices'), ...jest.requireActual('@/db/repos/settings'),
    useLive: (jest.requireActual('@/db/useLive') as typeof import('@/db/useLive')).useLive,
  };
});
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));

const mockPhone = {
  photos: 5000,
  access: 'all' as string,
  answer: 'all' as string,
  opens: 'yes' as string,
  picked: { items: [] as MediaItem[], refused: 0, onlyNow: [] as string[] },
  share: null as null | ((f: { items: MediaItem[]; refused: number; onlyNow: string[] }) => void),
  searched: [] as string[],
};
const mockPhoto = (n: number): MediaItem => ({ key: `p${n}`, kind: 'photo', source: 'library', uri: `u${n}`, name: `IMG_${n}.jpg`, modifiedAt: 1_790_000_000_000 - n * 3_600_000 });
jest.mock('@/sources/library', () => ({
  PAGE: 60,
  MAX_QUEUE: 5000,
  libraryPage: async (list: { kind: string; search?: string }, offset: number, limit: number) => {
    if (list.search) mockPhone.searched.push(list.search);
    const total = list.kind === 'photo' && ['all', 'some'].includes(mockPhone.access) ? (list.search === 'nothing' ? 0 : mockPhone.photos) : 0;
    const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => mockPhoto(offset + i));
    return { items, total, nextOffset: offset + items.length < total && items.length ? offset + items.length : undefined };
  },
  libraryGroups: async (kind: string, _by: string, search?: string) => (search === 'nothing' ? [] : [
    { by: 'folder', id: 'a', name: 'Camera', count: 10, newest: 1 }, { by: 'folder', id: kind, name: `B ${kind}`, count: 20, newest: 2 },
  ]),
  libraryAccess: async () => mockPhone.access,
  askLibraryAccess: async () => (mockPhone.access = mockPhone.answer),
  changeSelection: async () => void (mockPhone.photos = 12),
}));
jest.mock('@/sources/files', () => ({ openFromFiles: async () => mockPhone.picked, itemStillOpens: async () => mockPhone.opens }));
jest.mock('@/sources/share', () => ({ onShare: (l: typeof mockPhone.share) => ((mockPhone.share = l), () => (mockPhone.share = null)) }));
jest.mock('@/media/probe', () => ({ probeMedia: jest.fn() }));

const film = (n: number, more: Partial<MediaItem> = {}): MediaItem => ({ key: `v${n}`, kind: 'video', source: 'library', uri: `v${n}`, name: `v${n}.mp4`, ...more });
const tv = { deviceId: 'd1', name: 'Living Room TV', target: {}, capabilities: { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'none', rotateVideo: false } } as unknown as CastSnapshot['tv'];
const set = (p: Partial<CastSnapshot>) => act(async () => (cast() as unknown as { set(p: Partial<CastSnapshot>): void }).set(p));
const settle = (ms = 0) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

/** Renders a hook; `now()` = its last value. */
async function hook<T>(use: () => T) {
  let value!: T;
  function Probe() {
    const v = use();
    useEffect(() => void (value = v));
    return null;
  }
  const { unmount } = await draw(<Probe />);
  return { now: () => value, unmount };
}
const toast = () => toasts.get()?.message ?? null;
const pickerOpen = async () => {
  const h = await hook(useTvPickerOpen);
  const open = h.now();
  await h.unmount();
  return open;
};

let castSpy: jest.SpyInstance;
beforeAll(() => {
  initCast({ db, clock: systemClock, random: () => 0.5, providers: {}, server: noServer, host: noHost, media: noMedia, music: noMusic, network: noNetwork });
});
beforeEach(async () => {
  Object.assign(mockPhone, { photos: 5000, access: 'all', answer: 'all', opens: 'yes', picked: { items: [], refused: 0, onlyNow: [] }, searched: [] });
  mockRouter.push.mockClear();
  mockRouter.replace.mockClear();
  forgetLists();
  closeTvPicker();
  hideToast();
  await set({ phase: 'disconnected', tv: null, status: 'idle', queue: { entries: [], index: 0, repeat: 'off', shuffle: false } });
  castSpy = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false });
});
afterEach(() => castSpy.mockRestore());

const PHOTOS = [{ kind: 'photo' as const }];

describe('a list on a screen', () => {
  it('60 at once, all 5,000 read soon after and shown as the grid is scrolled; the next visit shows them without waiting', async () => {
    const h = await hook(() => useLibraryList(PHOTOS));
    expect(h.now()).toMatchObject({ status: 'ready', total: 5000 });
    expect((await h.now().loader.all()).items).toHaveLength(5000);
    expect(h.now().items).toHaveLength(60);
    await act(async () => {
      while (await h.now().loader.more());
    });
    expect(h.now().items).toHaveLength(5000);
    await h.unmount();
    const again = await hook(() => useLibraryList(PHOTOS));
    expect(again.now().items).toHaveLength(5000);
    await again.unmount();
  });

  it('no permission → allowed: the list fills; "Manage" reads it again', async () => {
    mockPhone.access = 'ask';
    const h = await hook(() => {
      const access = useLibraryAccess('photo');
      return { access, list: useLibraryList(PHOTOS, access.version) };
    });
    expect([h.now().access.access, h.now().list.total]).toEqual(['ask', 0]);
    mockPhone.answer = 'some';
    await act(() => h.now().access.allow());
    await settle();
    expect([h.now().access.access, h.now().list.total]).toEqual(['some', 5000]);
    await act(() => h.now().access.manage());
    await settle();
    expect(h.now().list.total).toBe(12);
    await h.unmount();
  });

  it('refused for good: opens the settings; allowed there: seen when the app is in front again', async () => {
    mockPhone.access = 'blocked';
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    let front: (s: string) => void = () => {};
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, l: typeof front) => ((front = l), { remove: () => {} })) as never);
    const h = await hook(() => useLibraryAccess('audio'));
    await act(() => h.now().allow());
    expect(open).toHaveBeenCalled();
    mockPhone.access = 'all';
    await act(async () => front('active'));
    expect(h.now()).toMatchObject({ access: 'all', version: 1 });
    await h.unmount();
  });

  it('albums, in the chosen order', async () => {
    const h = await hook(() => useLibraryGroups('photo', 'folder', 'largest'));
    expect(h.now()).toMatchObject({ status: 'ready', groups: [{ count: 20 }, { count: 10 }] });
    await h.unmount();
  });
});

describe('choosing several', () => {
  it('long press, "Select all", one taken out, cast; Back only leaves the mode', async () => {
    let back: () => unknown = () => false;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, l: () => unknown) => ((back = l), { remove: () => (back = () => false) })) as never);
    const loader = new ListLoader(PHOTOS);
    await loader.load();
    const h = await hook(() => useSelection(loader, 5000));
    expect(back()).toBe(false);
    await act(async () => h.now().toggle(mockPhoto(3)));
    expect(h.now()).toMatchObject({ active: true, count: 1, everything: false });
    await act(async () => h.now().selectAll());
    expect(h.now()).toMatchObject({ count: 5000, everything: true });
    await act(async () => h.now().toggle(mockPhoto(0)));
    const got: number[] = [];
    await act(() => h.now().finish((items, total) => void got.push(items.length, total)));
    expect(got).toEqual([4999, 4999]);
    expect(h.now().active).toBe(false);
    await act(async () => h.now().toggle(mockPhoto(3)));
    await act(async () => void expect(back()).toBe(true));
    expect(h.now().active).toBe(false);
    await h.unmount();
  });
});

describe('a tap', () => {
  const loaded = async () => {
    const l = new ListLoader(PHOTOS);
    await l.load();
    return l;
  };
  it('no TV: shown on the phone, and the list there grows to all of it', async () => {
    const l = await loaded();
    const opening = openItem(l, 'p5');
    expect(mockRouter.push).toHaveBeenCalledWith('/preview');
    expect(viewingNow()).toMatchObject({ index: 5 });
    await opening;
    expect(viewingNow()).toMatchObject({ index: 5, items: { length: 5000 } });
    expect(castSpy).not.toHaveBeenCalled();
  });
  it('with a TV: the whole list from that item on', async () => {
    await set({ phase: 'connected', tv });
    await openItem(await loaded(), 'p5');
    expect(castSpy).toHaveBeenCalledTimes(1);
    expect(castSpy.mock.calls[0][0]).toHaveLength(5000);
    expect(castSpy.mock.calls[0][1]).toEqual({ startIndex: 5 });
    expect(toast()).toBeNull();
  });
  it('more than 5,000: says so', async () => {
    mockPhone.photos = 12_000;
    await set({ phase: 'connected', tv });
    castSpy.mockRestore();
    castSpy = jest.spyOn(cast(), 'cast');
    await openItem(await loaded(), 'p5');
    expect(toast()).toBe('Only the first 5,000 items were added.');
  });
  it('"Cast all": photos → S-15; with a video → plays, or asks for a TV first', async () => {
    const photos = [mockPhoto(1), mockPhoto(2)];
    castMany(photos);
    expect(mockRouter.push).toHaveBeenCalledWith('/slideshow');
    const h = await hook(useSlideshowItems);
    expect(h.now()).toBe(photos);
    await h.unmount();
    expect(castSpy).not.toHaveBeenCalled();
    castSpy.mockReturnValue({ result: 'needsTv', truncated: false });
    await act(async () => castMany([mockPhoto(1), film(1)]));
    expect(await pickerOpen()).toBe(true);
    castMany([mockPhoto(1)]); // a single photo needs no slideshow
    expect(castSpy).toHaveBeenCalledTimes(2);
  });
  it('protected tracks: says why', async () => {
    castSpy.mockRestore();
    castSpy = jest.spyOn(cast(), 'cast');
    castMany([film(1, { kind: 'audio', locked: true })]);
    expect(toast()).toBe('None of these tracks can be cast.');
  });
  it('queue and favorites, each with its toast', async () => {
    playNext([film(1)]);
    expect(toast()).toBe('Added to queue');
    addToQueue(Array.from({ length: 5000 }, (_, i) => film(i)));
    expect(toast()).toBe('Only the first 5,000 items were added.');
    addToQueue([film(1)]);
    expect(toast()).toBe('The queue is full (5,000 items).');
    favorite(film(1));
    expect([toast(), isFavorite(db, 'v1')]).toEqual(['Kept in Favorites.', true]);
    favorite(film(1));
    expect([toast(), isFavorite(db, 'v1')]).toEqual(['Removed from Favorites.', false]);
    favoriteMany(Array.from({ length: 5000 }, (_, i) => mockPhoto(i)));
    expect(listFavorites(db)).toHaveLength(5000);
  });
  it('"Open from Files": Back, some refused, all refused', async () => {
    await openFiles();
    expect([toast(), mockRouter.push.mock.calls.length]).toEqual([null, 0]);
    mockPhone.picked = { items: [film(1)], refused: 2, onlyNow: [] };
    await openFiles();
    expect([toast(), viewingNow()?.items[0]?.key]).toEqual(['2 files can’t be cast and were left out.', 'v1']);
    mockPhone.picked = { items: [], refused: 1, onlyNow: [] };
    await openFiles();
    expect(toast()).toBe('TVBeam can’t open this type of file.');
  });
});

describe('search', () => {
  it('waits for the typing, groups, remembers what was opened', async () => {
    const h = await hook(useSearch);
    expect(h.now()).toMatchObject({ status: 'idle', recent: [] });
    await act(async () => h.now().setQuery('b'));
    await act(async () => h.now().setQuery('be '));
    expect(h.now().status).toBe('searching');
    await settle(250);
    expect(new Set(mockPhone.searched)).toEqual(new Set(['be']));
    expect(h.now()).toMatchObject({ status: 'found', shown: 'be', found: { photos: { items: { length: 6 }, total: 5000 }, albums: { total: 3 }, videos: { total: 0 } } });
    await act(async () => h.now().keep());
    expect(h.now().recent).toEqual(['be']);
    await act(async () => h.now().setQuery(''));
    expect(h.now()).toMatchObject({ status: 'idle', found: null });
    await act(async () => h.now().clearRecent());
    expect(h.now().recent).toEqual([]);
    await h.unmount();
  });
});

it('Share: opens the sheet once; another share replaces what is in it', async () => {
  const off = listenForShares();
  const h = await hook(useShared);
  await act(async () => mockPhone.share!({ items: [film(1)], refused: 0, onlyNow: [] }));
  await act(async () => mockPhone.share!({ items: [film(2)], refused: 1, onlyNow: [] }));
  expect(mockRouter.push.mock.calls).toEqual([['/share']]);
  expect(h.now()).toMatchObject({ items: [{ key: 'v2' }], refused: 1 });
  await act(async () => doneWithShared());
  expect(h.now()).toBeNull();
  await act(async () => mockPhone.share!({ items: [film(3)], refused: 0, onlyNow: [] }));
  expect(mockRouter.push).toHaveBeenCalledTimes(2);
  await act(async () => doneWithShared());
  await h.unmount();
  off();
});

it('View on phone: the next one, ♡, why it cannot be shown', async () => {
  const l = new ListLoader(PHOTOS);
  await l.load();
  await openItem(l, 'p1');
  const h = await hook(usePreview);
  expect(h.now()).toMatchObject({ item: { key: 'p1' }, tvName: null });
  await act(async () => h.now().show(2));
  expect(h.now().item?.key).toBe('p2');
  for (const [opens, why] of [['yes', 'format'], ['gone', 'E-08'], ['unreachable', 'E-07']]) {
    mockPhone.opens = opens!;
    await act(() => h.now().failed(h.now().item!));
    expect(h.now().troubleOf(h.now().item!)).toBe(why);
  }
  await act(async () => h.now().show(3));
  expect(h.now().troubleOf(h.now().item!)).toBeNull();
  await act(async () => h.now().cast());
  expect(castSpy).toHaveBeenCalledWith(h.now().items, { startIndex: 3 });
  await set({ phase: 'connected', tv });
  expect(h.now().tvName).toBe('Living Room TV');
  await h.unmount();
});

it('first start: three pages, "Skip", the question, then the library whatever the answer', async () => {
  mockPhone.answer = 'ask';
  const h = await hook(useOnboarding);
  await act(async () => h.now().next());
  expect(h.now().page).toBe(1);
  await act(async () => h.now().skip());
  expect(h.now().page).toBe(2);
  await act(() => h.now().allow());
  expect(mockRouter.replace).toHaveBeenCalledWith('/');
  await h.unmount();
});

it('"Reconnect to …" after the app was started again: the TV of last time, ✕ hides it', async () => {
  const { listDevices, rememberDevice, renameDevice } = jest.requireActual('@/db/repos/devices') as typeof import('@/db/repos/devices');
  const target = { id: 't', kind: 'cast' as const, name: 'Living Room TV', ip: '192.168.1.30' };
  rememberDevice(db, [target], Date.now());
  renameDevice(db, listDevices(db)[0]!.id, 'Den');
  const connect = jest.spyOn(cast(), 'connect').mockResolvedValue('connected');
  const h = await hook(useReconnectStrip);
  expect(h.now().tv).toBe('Den');
  await act(async () => void (await h.now().reconnect()));
  expect(connect.mock.calls[0]![0]).toMatchObject([{ kind: 'cast', ip: '192.168.1.30' }]);
  await act(async () => h.now().close());
  expect(h.now().tv).toBeNull();
  await h.unmount();
});

describe('"!" on cards', () => {
  it('one file at a time; scrolled past = not read; read once', async () => {
    const asked: string[] = [];
    const answer: (() => void)[] = [];
    const signs = new FormatSigns((uri) => new Promise((done) => {
      asked.push(uri);
      answer.push(() => done(uri === 'v0' ? { container: 'mkv', videoCodec: 'hevc', audio: [], subtitles: [] } : { container: 'mp4', videoCodec: 'h264', audio: [], subtitles: [] }));
    }));
    signs.look([film(0), film(1), mockPhoto(1), film(2, { sourceId: 'nas' })]);
    expect(asked).toEqual(['v0']);
    signs.look([film(8), film(9)]);
    for (let i = 0; i < 3; i++) {
      answer[i]!();
      await settle();
    }
    expect(asked).toEqual(['v0', 'v8', 'v9']);
    expect([signs.get('v0')?.verdict, signs.get('v8')?.verdict, signs.get('v1')]).toEqual(['mayNotPlay', 'good', undefined]);
    signs.look([film(0), film(8)]);
    expect(asked).toHaveLength(3);
  });
  it('a file that cannot be read gets no sign and is not tried for ever', async () => {
    const probe = jest.fn().mockRejectedValue(new Error('gone'));
    const signs = new FormatSigns(probe);
    signs.look([film(0)]);
    await settle();
    signs.look([film(0)]);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(signs.get('v0')).toBeUndefined();
  });
});

it('favorites already there keep their place when many are added', () => {
  addFavorites(db, [film(50)], 1);
  favoriteMany([film(50), film(51)]);
  expect(listFavorites(db, 'video').map((f) => f.itemKey)).toEqual(['v51', 'v50']);
});
