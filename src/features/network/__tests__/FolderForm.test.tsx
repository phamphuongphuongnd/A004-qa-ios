/** S-09 as drawn: required fields, connecting, what the server says, edit, remove, leaving without saving. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { addNetworkFolder, db, deleteNetworkFolder, listNetworkFolders } from '@/db';
import { checkRules, quickSheets, settle, startController, WINDOWS, words, type Drawn } from '@/features/library/testing/screen';
import type { SourceErrorCode } from '@/net/sourceError';
import { byId, byLabel, draw, tap } from '@/ui/testing';

import { FolderForm } from '../FolderForm';

jest.setTimeout(30_000);
const mockSmb = { error: null as SourceErrorCode | null, wait: null as Promise<void> | null, noSafe: false };
const mockCheck = jest.fn();
const mockSafe = new Map<string, string>();
const mockChanged = jest.fn();
const mockBack = jest.fn();
let mockGuard = false;
let mockLeave: (e: { repeat: () => void }) => void = () => {};
let mockParams: Record<string, string> = {};
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { back: () => mockBack(), canGoBack: () => true, push: jest.fn() } }));
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams, useFocusEffect: () => {}, useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({ setOptions: () => {} }),
  usePreventRemove: (on: boolean, f: typeof mockLeave) => {
    mockGuard = on;
    mockLeave = f;
  },
}));
jest.mock('@/db', () => (jest.requireActual('../testing/db') as typeof import('../testing/db')).networkDbModule());
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('../servers', () => ({}));
jest.mock('../folderList', () => ({ networkFolderChanged: (id: string) => mockChanged(id) }));
jest.mock('@/sources/files', () => ({}));
jest.mock('@/sources/smb', () => ({
  parseSmbAddress: (jest.requireActual('@/sources/smb/address') as typeof import('@/sources/smb/address')).parseSmbAddress,
  smb: {
    available: true,
    check: async (...a: unknown[]) => {
      mockCheck(...a);
      await mockSmb.wait;
      if (mockSmb.error) throw new (jest.requireActual('@/net/sourceError') as typeof import('@/net/sourceError')).SourceError(mockSmb.error);
    },
    savedPassword: async (id: string) => mockSafe.get(id) ?? '',
    savePassword: async (id: string, p: string) => {
      if (mockSmb.noSafe) throw new Error('keystore');
      mockSafe.set(id, p);
    },
    forget: async (id: string) => void mockSafe.delete(id),
  },
}));

const open = async (params: Record<string, string> = {}, theme: 'light' | 'dark' = 'light') => {
  mockParams = params;
  const d = await draw(<FolderForm />, { theme, width: mockWindow.width, height: mockWindow.height });
  await settle();
  return d;
};
const input = (d: Drawn, id: string) => {
  const n = byId(d.all(), id);
  if (!n) throw new Error(`no field ${id}`);
  return n;
};
const type = (d: Drawn, id: string, text: string) => act(async () => (input(d, id).props.onChangeText ?? ((v: string) => input(d, id).props.onChange({ nativeEvent: { text: v } })))(text));
const save = async (d: Drawn) => {
  await tap(byLabel(d.all(), 'Save'));
  await settle(30);
};
const family = () => {
  const id = addNetworkFolder(db, { name: 'Family videos', host: '192.168.1.20', share: 'video', path: 'films', userName: 'minh' }, 1);
  mockSafe.set(id, 'secret');
  return id;
};

beforeAll(() => void startController());
beforeEach(async () => {
  Object.assign(mockSmb, { error: null, wait: null, noSafe: false });
  mockSafe.clear();
  [mockCheck, mockBack, mockChanged].forEach((f) => f.mockClear());
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  listNetworkFolders(db).forEach((f) => deleteNetworkFolder(db, f.id));
  quickSheets();
  await settle(80);
});

it('Save is never dead: the two required fields say what is missing, and stop saying it while being corrected', async () => {
  const d = await open();
  expect(byLabel(d.all(), 'Save')!.props.accessibilityState).toMatchObject({ disabled: false });
  await save(d);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Enter the server address.', 'Enter the shared folder name.']));
  expect(mockCheck).not.toHaveBeenCalled();
  await type(d, 'host', 'minh@nas');
  expect(words(d.all())).not.toContain('Enter the server address.');
  await type(d, 'share', 'video');
  await save(d);
  expect(words(d.all())).toContain('Enter the server address.');
  await d.unmount();
});

it('connects first, then saves and leaves; the password goes to the safe only', async () => {
  let go = () => {};
  mockSmb.wait = new Promise((ok) => (go = ok));
  const d = await open();
  await type(d, 'host', '192.168.1.20');
  await type(d, 'share', 'video');
  await type(d, 'user', 'minh');
  await type(d, 'password', 'secret');
  expect(mockGuard).toBe(true);
  await save(d);
  expect(words(d.all())).toContain('Connecting…');
  expect(input(d, 'host').props.editable).toBe(false);
  expect(listNetworkFolders(db)).toEqual([]);
  await act(async () => go());
  await settle(30);
  const [row] = listNetworkFolders(db);
  expect(row).toMatchObject({ name: 'video', host: '192.168.1.20', share: 'video', path: '', userName: 'minh' });
  expect(JSON.stringify(row)).not.toContain('secret');
  expect(mockSafe.get(row!.id)).toBe('secret');
  expect(mockGuard).toBe(false);
  expect(mockBack).toHaveBeenCalledTimes(1);
  await d.unmount();
});

it('a pasted address fills in the folder; a guest has no name and no password', async () => {
  const d = await open();
  await type(d, 'host', '\\\\NAS\\Movies\\2025');
  await tap(byLabel(d.all(), 'Guest (no password)'));
  expect(byId(d.all(), 'user')).toBeUndefined();
  expect(byId(d.all(), 'password')).toBeUndefined();
  await type(d, 'name', 'Films');
  await save(d);
  expect(listNetworkFolders(db)).toMatchObject([{ name: 'Films', host: 'NAS', share: 'Movies', path: '2025', userName: null }]);
  expect(mockCheck.mock.calls[0]![1]).toBe('');
  await d.unmount();
});

it.each([
  ['unreachable', 'Can’t reach this server. Check the address and that it’s on.'],
  ['signIn', 'Wrong user name or password.'],
  ['noAccess', 'Wrong user name or password, or this account can’t open the folder.'],
  ['shareMissing', 'This folder doesn’t exist on the server.'],
] as const)('%s: says so over the button, keeps what was typed, saves nothing', async (code, text) => {
  mockSmb.error = code;
  const d = await open();
  await type(d, 'host', 'NAS');
  await type(d, 'share', 'video');
  await save(d);
  expect(words(d.all())).toEqual(expect.arrayContaining([text, 'Save']));
  expect(input(d, 'host').props).toMatchObject({ value: 'NAS', editable: true });
  expect(listNetworkFolders(db)).toEqual([]);
  expect(mockBack).not.toHaveBeenCalled();
  await type(d, 'share', 'videos');
  expect(words(d.all())).not.toContain(text);
  await d.unmount();
});

it('the safe of the phone refuses: no folder without its password', async () => {
  mockSmb.noSafe = true;
  const d = await open();
  await type(d, 'host', 'NAS');
  await type(d, 'share', 'video');
  await type(d, 'user', 'minh');
  await type(d, 'password', 'secret');
  await save(d);
  expect(listNetworkFolders(db)).toEqual([]);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Something went wrong', 'Save']));
  await d.unmount();
});

it('edit: the password is not shown and stays when left alone; a new one replaces it', async () => {
  const id = family();
  const d = await open({ id });
  expect(words(d.all())).toContain('Edit network folder');
  expect(input(d, 'share').props.value).toBe('video/films');
  expect(input(d, 'password').props.value).toBe('');
  expect(mockGuard).toBe(false);
  await type(d, 'host', '192.168.1.21');
  await save(d);
  expect(mockCheck.mock.calls[0]![1]).toBe('secret');
  expect(listNetworkFolders(db)).toMatchObject([{ id, host: '192.168.1.21', share: 'video', path: 'films' }]);
  expect(mockSafe.get(id)).toBe('secret');
  expect(mockChanged).toHaveBeenCalledWith(id);
  await d.unmount();
  const e = await open({ id });
  await type(e, 'password', 'new');
  await save(e);
  expect(mockSafe.get(id)).toBe('new');
  await e.unmount();
});

it('edit: "Remove network folder" asks, removes row and password, leaves', async () => {
  const id = family();
  const d = await open({ id });
  await tap(byLabel(d.all(), 'Remove network folder'));
  expect(words(d.all())).toContain('Remove “Family videos”?');
  await tap(byLabel(d.all(), 'Remove'));
  await settle(80);
  expect(listNetworkFolders(db)).toEqual([]);
  expect(mockSafe.size).toBe(0);
  expect(mockBack).toHaveBeenCalledTimes(1);
  await d.unmount();
});

it('leaving with changes asks; leaving while it connects saves nothing later', async () => {
  let go = () => {};
  mockSmb.wait = new Promise((ok) => (go = ok));
  const d = await open();
  await type(d, 'host', 'NAS');
  await type(d, 'share', 'video');
  await save(d);
  const gone = jest.fn();
  await act(async () => mockLeave({ repeat: gone }));
  expect(words(d.all())).toContain('Discard changes?');
  await tap(byLabel(d.all(), 'Discard'));
  expect(gone).toHaveBeenCalled();
  await d.unmount();
  await act(async () => go());
  await settle(30);
  expect(listNetworkFolders(db)).toEqual([]);
  expect(mockBack).not.toHaveBeenCalled();
});

it.each(WINDOWS)('$width x $height, text x$fontScale: rules in every state, light and dark', async (w) => {
  mockWindow = { ...w, scale: 2 };
  const id = family();
  for (const theme of ['light', 'dark'] as const) {
    for (const params of [{}, { id }] as Record<string, string>[]) {
      mockSmb.error = 'noAccess';
      const d = await open(params, theme);
      checkRules(d.all());
      await save(d);
      checkRules(d.all());
      await d.unmount();
    }
  }
});
