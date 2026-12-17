/** S-08 as drawn: servers and network folders, paths, pages, every kind of trouble, five windows, light and dark. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { addNetworkFolder, db, deleteNetworkFolder, listNetworkFolders } from '@/db';
import { lastList } from '@/features/library/testing/flashList';
import { checkRules, noTv, quickSheets, setCast, settle, startController, TV, WINDOWS, words } from '@/features/library/testing/screen';
import { viewingNow } from '@/features/library/viewing';
import type { MediaItem } from '@/media/types';
import { SourceError, type SourceErrorCode } from '@/net/sourceError';
import type { MediaServer } from '@/sources/mediaServer';
import { cast } from '@/state';
import { byLabel, draw, tap } from '@/ui/testing';

import { Folder } from '../Folder';
import { closeServers, networkFolderChanged } from '../folderList';

jest.setTimeout(30_000);
const mockNas = {
  id: 'nas',
  name: 'Home NAS',
  files: 3,
  /** Pages before this one hold nothing the app can show. */
  texts: 0,
  error: null as SourceErrorCode | null,
  /** Answers only after it was opened again. */
  moved: false,
  opened: 0,
  asked: [] as [string, number][],
  repeats: false,
  silent: false,
};
const mockSmb = { error: null as SourceErrorCode | null, asked: [] as string[] };
const mockFile = (n: number): MediaItem => ({ key: `nas/${n}`, kind: 'video', source: 'mediaServer', sourceId: 'nas', uri: `http://192.0.2.10/${n}.mkv`, name: `Family film ${n}.mkv`, sizeBytes: 4.5 * 1024 ** 3, durationMs: 2_885_000 });
const mockRouter = { push: jest.fn(), dismiss: jest.fn(), back: jest.fn(), canGoBack: () => true };
let mockParams: Record<string, string> = {};
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockRouter.push(to), dismiss: (n: number) => mockRouter.dismiss(n), back: () => mockRouter.back(), canGoBack: () => true } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useLocalSearchParams: () => mockParams, useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({ setOptions: () => {} }), usePreventRemove: () => {} };
});
jest.mock('@/db', () => (jest.requireActual('../testing/db') as typeof import('../testing/db')).networkDbModule());
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/sources/files', () => ({}));
jest.mock('@/media/probe', () => ({ probeMedia: async () => null }));
jest.mock('@shopify/flash-list', () => jest.requireActual('@/features/library/testing/flashList'));
jest.mock('../servers', () => ({ serverOf: (id: string): MediaServer | null => (id === 'nas' ? { id, name: mockNas.name, descriptionUrl: 'http://192.0.2.10/' } : null) }));
jest.mock('@/sources/mediaServer', () => ({
  ROOT_FOLDER: '0',
  mediaServers: {
    open: async () => {
      const round = ++mockNas.opened;
      return {
        list: async (folder: { id: string }, start = 0) => {
          if (mockNas.silent) await new Promise(() => {});
          mockNas.asked.push([folder.id, start]);
          if (mockNas.error) throw new (jest.requireActual('@/net/sourceError') as typeof import('@/net/sourceError')).SourceError(mockNas.error);
          if (mockNas.moved && round === 1 && mockNas.asked.length > 1) throw new (jest.requireActual('@/net/sourceError') as typeof import('@/net/sourceError')).SourceError('unreachable');
          if (start < mockNas.texts) return { folders: [], items: [], next: start + 100 };
          const from = mockNas.repeats ? 0 : start - mockNas.texts;
          const items = Array.from({ length: Math.max(0, Math.min(100, mockNas.files - from)) }, (_, i) => mockFile(from + i));
          const next = from + items.length < mockNas.files ? start + 100 : null;
          return { folders: start || folder.id !== '0' ? [] : [{ id: 'm', name: 'Movies', count: 14 }], items, next };
        },
      };
    },
  },
}));
jest.mock('@/sources/smb', () => ({
  smb: {
    list: async (row: { host: string }, path: string) => {
      mockSmb.asked.push(`${row.host}/${path}`);
      if (mockSmb.error) throw new (jest.requireActual('@/net/sourceError') as typeof import('@/net/sourceError')).SourceError(mockSmb.error);
      return { folders: path ? [] : [{ name: '2025', path: '2025' }], items: [] };
    },
  },
}));

const family = async () => {
  const id = addNetworkFolder(db, { name: 'Family videos', host: 'NAS', share: 'video', path: '', userName: 'minh' }, 1);
  await settle(80); // the screens hear of a write a moment later
  return id;
};
const open = async (params: Record<string, string>, theme: 'light' | 'dark' = 'light') => {
  mockParams = params;
  const d = await draw(<Folder />, { theme, width: mockWindow.width, height: mockWindow.height });
  await settle(30);
  return d;
};
const path = (...steps: [string, string][]) => JSON.stringify(steps.map(([id, name]) => ({ id, name })));

beforeAll(() => void startController());
beforeEach(async () => {
  Object.assign(mockNas, { files: 3, texts: 0, error: null, moved: false, opened: 0, asked: [], repeats: false, silent: false });
  Object.assign(mockSmb, { error: null, asked: [] });
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  Object.values(mockRouter).forEach((f) => 'mockClear' in f && f.mockClear());
  listNetworkFolders(db).forEach((f) => deleteNetworkFolder(db, f.id));
  closeServers();
  quickSheets();
  await noTv();
  await settle(80);
});

it('a server: folders first, then files; into a folder, and back by the path', async () => {
  const d = await open({ server: 'nas' });
  expect(words(d.all())).toEqual(expect.arrayContaining(['Home NAS', 'Movies', '14 items', 'Family film 0.mkv', '4.5 GB · 48:05', 'Cast all']));
  await tap(byLabel(d.all(), 'Movies, 14 items'));
  expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/network/folder', params: { server: 'nas', path: path(['m', 'Movies']) } });
  await d.unmount();
  const e = await open({ server: 'nas', path: path(['m', 'Movies'], ['y', '2025']) });
  expect(mockNas.asked.at(-1)).toEqual(['y', 0]);
  expect(mockNas.opened).toBe(1);
  expect(byLabel(e.all(), '2025')).toBeUndefined();
  await tap(byLabel(e.all(), 'Movies'));
  expect(mockRouter.dismiss).toHaveBeenLastCalledWith(1);
  await tap(byLabel(e.all(), 'Home NAS'));
  expect(mockRouter.dismiss).toHaveBeenLastCalledWith(2);
  await e.unmount();
});

it('a tap: on the phone without a TV; with one the rest of the folder follows, also the pages not read yet', async () => {
  mockNas.files = 250;
  const d = await open({ server: 'nas' });
  expect(mockNas.asked).toHaveLength(1);
  await tap(byLabel(d.all(), 'Family film 1.mkv, 4.5 GB · 48:05'));
  expect(mockRouter.push).toHaveBeenCalledWith('/preview');
  await settle();
  expect(viewingNow()).toMatchObject({ index: 1 });
  expect(viewingNow()?.items).toHaveLength(250);
  await d.unmount();

  await setCast({ phase: 'connected', tv: TV });
  const spy = jest.spyOn(cast(), 'cast').mockReturnValue({ result: 'started', truncated: false });
  const e = await open({ server: 'nas' });
  await tap(byLabel(e.all(), 'Family film 2.mkv, 4.5 GB · 48:05'));
  await settle();
  expect(spy.mock.calls[0]![0]).toHaveLength(250);
  expect(spy.mock.calls[0]![1]).toEqual({ startIndex: 2 });
  await tap(byLabel(e.all(), 'Cast all'));
  await settle();
  expect(spy.mock.calls[1]![0]).toHaveLength(250);
  spy.mockRestore();
  await e.unmount();
});

it('reads on when the end is near; a server that repeats itself, and pages without media, do not trap it', async () => {
  mockNas.files = 250;
  const d = await open({ server: 'nas' });
  await act(async () => lastList.props!.onEndReached!());
  await settle();
  expect(lastList.props!.data).toHaveLength(201);
  await act(async () => lastList.props!.onEndReached!());
  await settle();
  expect(lastList.props!.data).toHaveLength(251);
  await act(async () => lastList.props!.onEndReached!());
  expect(mockNas.asked).toHaveLength(3);
  await d.unmount();

  Object.assign(mockNas, { repeats: true, asked: [] });
  const e = await open({ server: 'nas' });
  for (let i = 0; i < 4; i++) await act(async () => lastList.props!.onEndReached!());
  expect(mockNas.asked).toHaveLength(2);
  await e.unmount();

  Object.assign(mockNas, { repeats: false, files: 2, texts: 300, asked: [] });
  const f = await open({ server: 'nas', path: path(['m', 'Movies']) });
  expect(words(f.all())).toContain('Family film 1.mkv');
  await f.unmount();
});

it('a server that is off: "Try again"; one that moved is found again without a word', async () => {
  mockNas.error = 'unreachable';
  const d = await open({ server: 'nas' });
  expect(words(d.all())).toEqual(expect.arrayContaining(['Can’t reach Home NAS', 'Check that it’s on and connected.']));
  mockNas.error = null;
  await tap(byLabel(d.all(), 'Try again'));
  await settle();
  expect(words(d.all())).toContain('Movies');
  await d.unmount();

  closeServers();
  Object.assign(mockNas, { moved: true, opened: 0, asked: [] });
  const e = await open({ server: 'nas' });
  await e.unmount();
  const f = await open({ server: 'nas', path: path(['m', 'Movies']) });
  expect(words(f.all())).toContain('Family film 1.mkv');
  expect(mockNas.opened).toBe(2);
  await f.unmount();
});

it('empty, gone, no such server', async () => {
  mockNas.files = 0;
  const d = await open({ server: 'nas', path: path(['e', 'Empty']) });
  expect(words(d.all())).toContain('This folder has no photos, videos or music.');
  expect(words(d.all())).not.toContain('Cast all');
  await d.unmount();
  mockNas.error = 'notFound';
  const e = await open({ server: 'nas', path: path(['x', 'Old']) });
  expect(words(e.all())).toContain('This folder isn’t there anymore.');
  await tap(byLabel(e.all(), 'Go back'));
  expect(mockRouter.back).toHaveBeenCalled();
  await e.unmount();
  const f = await open({ server: 'other' });
  expect(words(f.all())).toContain('This folder isn’t there anymore.');
  await f.unmount();
});

it.each([
  ['signIn', 'Wrong user name or password.'],
  ['noAccess', 'Wrong user name or password, or this account can’t open the folder.'],
  ['shareMissing', 'This folder doesn’t exist on the server.'],
  ['notFound', 'This folder doesn’t exist on the server.'],
] as const)('network folder, %s: says it, "Edit" leads to S-09, and after that it reads again', async (error, text) => {
  const id = await family();
  mockSmb.error = error;
  const d = await open({ folder: id });
  expect(words(d.all())).toContain(text);
  await tap(byLabel(d.all(), 'Edit'));
  expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/network/add', params: { id } });
  mockSmb.error = null;
  await act(async () => networkFolderChanged(id));
  await settle();
  expect(words(d.all())).toContain('2025');
  await tap(byLabel(d.all(), '2025'));
  expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/network/folder', params: { folder: id, path: path(['2025', '2025']) } });
  await d.unmount();
});

it('network folder: removed while it is open; a subfolder that is gone; an unknown error', async () => {
  const id = await family();
  mockSmb.error = 'notFound';
  const d = await open({ folder: id, path: path(['old', 'old']) });
  expect(words(d.all())).toContain('This folder isn’t there anymore.');
  await d.unmount();
  mockSmb.error = 'unknown';
  const e = await open({ folder: id });
  expect(words(e.all())).toEqual(expect.arrayContaining(['Something went wrong', 'Try again']));
  await act(async () => deleteNetworkFolder(db, id));
  await settle(80);
  expect(words(e.all())).toContain('This folder isn’t there anymore.');
  await e.unmount();
});

it.each(WINDOWS)('$width x $height, text x$fontScale: rules in every state, light and dark', async (w) => {
  mockWindow = { ...w, scale: 2 };
  const id = await family();
  const deep = path(['m', 'Movies of the whole family'], ['y', '2025 at the lake house']);
  for (const theme of ['light', 'dark'] as const) {
    for (const [params, nas, share] of [
      [{ server: 'nas', path: deep }, {}, null],
      [{ server: 'nas' }, { silent: true }, null],
      [{ server: 'nas' }, { error: 'unreachable' }, null],
      [{ server: 'nas', path: deep }, { error: 'notFound' }, null],
      [{ folder: id }, {}, 'noAccess'],
      [{ folder: id }, {}, null],
    ] as const) {
      Object.assign(mockNas, { error: null, silent: false }, nas);
      mockSmb.error = share;
      const d = await open(params, theme);
      // File names look like a missing text to the check.
      checkRules(d.all().filter((n) => n.type !== 'Text' || !/\.mkv$/.test(words([n])[0] ?? '')));
      await d.unmount();
    }
  }
});

it('SourceError is what the sources throw', () => expect(new SourceError('signIn').code).toBe('signIn'));
