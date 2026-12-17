/** S-07 as drawn: every state, five windows, light and dark. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';

import { addNetworkFolder, db, deleteNetworkFolder, listNetworkFolders } from '@/db';
import { checkRules, quickSheets, settle, startController, WINDOWS, words } from '@/features/library/testing/screen';
import type { MediaServer } from '@/sources/mediaServer';
import type { Availability } from '@/targets/types';
import { byLabel, draw, tap } from '@/ui/testing';

import { NetworkPane } from '../NetworkPane';
import { forgetServers } from '../servers';

const mockNet = {
  availability: 'ready' as Availability,
  smb: true,
  found: null as null | ((s: MediaServer) => void),
  over: null as null | (() => void),
  wifi: new Set<(w: { connected: boolean }) => void>(),
};
const mockForget = jest.fn(async (_id: string) => undefined);
const mockPush = jest.fn();
const mockOpened = jest.fn();
jest.setTimeout(30_000);
let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to), canGoBack: () => true, back: jest.fn() } }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => React.useEffect(f, [f]), useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({ setOptions: () => {} }), usePreventRemove: () => {} };
});
jest.mock('@/db', () => (jest.requireActual('../testing/db') as typeof import('../testing/db')).networkDbModule());
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/features/library/actions', () => ({ openFiles: async () => mockOpened('files') }));
jest.mock('@/services/phoneSettings', () => ({ openWifiSettings: async () => mockOpened('wifi'), openAppSettings: async () => mockOpened('app') }));
jest.mock('@/net', () => ({ lanNetwork: () => ({ onWifiChange: (f: (w: { connected: boolean }) => void) => (mockNet.wifi.add(f), () => void mockNet.wifi.delete(f)) }) }));
jest.mock('@/sources/smb', () => ({ smb: { get available() { return mockNet.smb; }, forget: (id: string) => mockForget(id) } }));
jest.mock('@/sources/mediaServer', () => ({
  mediaServers: {
    availability: async () => mockNet.availability,
    discover: (found: (s: MediaServer) => void, signal: AbortSignal) =>
      new Promise<void>((ok) => {
        Object.assign(mockNet, { found, over: ok });
        signal.addEventListener('abort', () => ok());
      }),
  },
}));

const NAS: MediaServer = { id: 'nas', name: 'Home NAS', brand: 'Synology', descriptionUrl: 'http://192.0.2.10/' };
const PC: MediaServer = { id: 'pc', name: 'Office PC', ip: '192.0.2.11', descriptionUrl: 'http://192.0.2.11/' };
const answer = (...servers: MediaServer[]) => act(async () => servers.forEach((s) => mockNet.found?.(s)));
const over = () => act(async () => mockNet.over?.());
const family = (host = '192.168.1.20') => addNetworkFolder(db, { name: 'Family videos', host, share: 'video', path: '', userName: 'minh' }, 1);
const open = async (theme: 'light' | 'dark' = 'light') => {
  const d = await draw(<NetworkPane />, { theme, width: mockWindow.width, height: mockWindow.height });
  await settle();
  return d;
};

beforeAll(() => void startController());
beforeEach(() => {
  Object.assign(mockNet, { availability: 'ready', smb: true, found: null, over: null });
  mockNet.wifi.clear();
  mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
  [mockPush, mockOpened, mockForget].forEach((f) => f.mockClear());
  listNetworkFolders(db).forEach((f) => deleteNetworkFolder(db, f.id));
  forgetServers();
  quickSheets();
});

it('servers as they answer, offline when they do not the next time; a tap opens the folder', async () => {
  const d = await open();
  expect(words(d.all())).toContain('Looking for servers…');
  await answer(NAS, PC);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Home NAS', 'Synology', 'Office PC', '192.0.2.11']));
  expect(words(d.all())).not.toContain('Looking for servers…');
  await over();
  await tap(byLabel(d.all(), 'Search again'));
  await settle();
  expect(words(d.all())).not.toContain('Offline');
  await answer(NAS);
  await over();
  expect(byLabel(d.all(), 'Office PC, Offline')).toBeTruthy();
  expect(byLabel(d.all(), 'Home NAS, Synology')).toBeTruthy();
  await tap(byLabel(d.all(), 'Office PC, Offline'));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/network/folder', params: { server: 'pc' } });
  await d.unmount();
});

it('nothing found; a pull searches again', async () => {
  const d = await open();
  await over();
  expect(words(d.all())).toEqual(expect.arrayContaining(['No media servers found', 'Turn on media sharing on your NAS or computer, then pull to refresh.', 'Add network folder']));
  const scroll = () => d.all().find((n) => n.props.onRefresh) ?? d.all().find((n) => n.props.refreshControl)?.props.refreshControl;
  expect(scroll()).toBeTruthy();
  await act(async () => scroll().props.onRefresh());
  await settle();
  expect(words(d.all())).toContain('Looking for servers…');
  expect(scroll().props.refreshing).toBe(true);
  await over();
  expect(scroll().props.refreshing).toBe(false);
  await d.unmount();
});

it('network folders: open, add, edit, remove with the password', async () => {
  const id = family();
  const d = await open();
  await tap(byLabel(d.all(), 'Family videos, 192.168.1.20'));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/network/folder', params: { folder: id } });
  await tap(byLabel(d.all(), 'Add network folder'));
  expect(mockPush).toHaveBeenLastCalledWith('/network/add');
  await tap(byLabel(d.all(), 'More for Family videos'));
  await tap(byLabel(d.all(), 'Edit'));
  await settle(800);
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/network/add', params: { id } });
  await tap(byLabel(d.all(), 'More for Family videos'));
  await tap(byLabel(d.all(), 'Remove network folder'));
  await settle(800);
  expect(words(d.all())).toEqual(expect.arrayContaining(['Remove “Family videos”?', 'The files stay on the server.']));
  await tap(byLabel(d.all(), 'Cancel'));
  expect(listNetworkFolders(db)).toHaveLength(1);
  await tap(byLabel(d.all(), 'More for Family videos'));
  await tap(byLabel(d.all(), 'Remove network folder'));
  await settle(800);
  await tap(byLabel(d.all(), 'Remove'));
  expect(listNetworkFolders(db)).toEqual([]);
  expect(mockForget).toHaveBeenCalledWith(id);
  await settle(80);
  expect(words(d.all())).not.toContain('Family videos');
  await d.unmount();
});

it('no Wi-Fi: says so, and searches by itself when it is back', async () => {
  mockNet.availability = 'noWifi';
  const d = await open();
  expect(words(d.all())).toEqual(expect.arrayContaining(['Connect to Wi-Fi', 'Add network folder']));
  await tap(byLabel(d.all(), 'Open Wi-Fi settings'));
  expect(mockOpened).toHaveBeenCalledWith('wifi');
  mockNet.availability = 'ready';
  await act(async () => mockNet.wifi.forEach((f) => f({ connected: true })));
  await settle();
  expect(words(d.all())).toContain('Looking for servers…');
  const before = mockNet.found;
  await act(async () => mockNet.wifi.forEach((f) => f({ connected: true })));
  await settle();
  expect(mockNet.found).toBe(before);
  await d.unmount();
});

it('iPhone: no servers yet, folders are in the Files app; kept off the network: asks for it', async () => {
  Object.assign(mockNet, { availability: 'notOnThisPhone', smb: false });
  const d = await open();
  expect(words(d.all())).toEqual(expect.arrayContaining(['Media servers aren’t available on iPhone yet', 'Network folders on iPhone', 'Open from Files']));
  expect(byLabel(d.all(), 'Search again')).toBeUndefined();
  await tap(byLabel(d.all(), 'Open from Files'));
  expect(mockOpened).toHaveBeenCalledWith('files');
  await d.unmount();
  mockNet.availability = 'needsPermission';
  const e = await open();
  expect(words(e.all())).toContain('Allow local network access');
  await tap(byLabel(e.all(), 'Open settings'));
  expect(mockOpened).toHaveBeenLastCalledWith('app');
  await e.unmount();
});

it.each(WINDOWS)('$width x $height, text x$fontScale: rules in every state, light and dark', async (w) => {
  mockWindow = { ...w, scale: 2 };
  // Words with dots look like a missing text to the check.
  family('FAMILY-NAS');
  for (const theme of ['light', 'dark'] as const) {
    for (const availability of ['ready', 'noWifi', 'needsPermission', 'notOnThisPhone'] as const) {
      Object.assign(mockNet, { availability, smb: availability !== 'notOnThisPhone' });
      const d = await open(theme);
      checkRules(d.all());
      if (availability === 'ready') {
        await answer(NAS, { ...PC, ip: undefined });
        checkRules(d.all());
      }
      await d.unmount();
      forgetServers();
    }
  }
});
