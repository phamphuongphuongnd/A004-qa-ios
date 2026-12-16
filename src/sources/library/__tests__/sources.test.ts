import type { LibraryQuery, NativeEntry } from '../../native';

const mockShare = { came: () => {} };
const mockNative = {
  list: jest.fn(async (q: LibraryQuery) => ({
    total: 5400,
    items: Array.from({ length: Math.min(q.limit, 5400 - q.offset) }, (_, i) => ({ id: String(q.offset + i), uri: `content://m/${q.offset + i}`, name: `IMG_${i}.jpg` })),
  })),
  groups: jest.fn(async () => [{ id: '7', name: 'Summer trip', count: 148, newest: 1, coverUri: 'content://c', detail: null }]),
  refresh: jest.fn(),
  describe: jest.fn(async (uris: string[]): Promise<NativeEntry[]> => uris.map((uri, i) => ({ uri, name: ['a.mkv', 'b.pdf', 'c.mp3'][i], kept: i !== 2 }))),
  takeShare: jest.fn(async (): Promise<NativeEntry[]> => []),
  addListener: jest.fn((_: string, l: () => void) => ((mockShare.came = l), { remove: jest.fn() })),
};
jest.mock('expo', () => ({ requireNativeModule: () => mockNative }));
jest.mock('expo-share-intent/build/ExpoShareIntentModule', () => ({ __esModule: true, default: null }));
const mockPick = jest.fn();
jest.mock('expo-document-picker', () => ({ getDocumentAsync: (...a: unknown[]) => mockPick(...a) }));
const mockPermission = jest.fn();
jest.mock('expo-media-library', () => ({ getPermissionsAsync: (...a: unknown[]) => mockPermission(...a), requestPermissionsAsync: (...a: unknown[]) => mockPermission(...a) }));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

/* eslint-disable import/first */
import { openFromFiles } from '../../files';
import { onShare } from '../../share';
import { iosShareEntries } from '../../share/iosPayload';
import { toItem } from '../../toItem';
import { askLibraryAccess, everythingIn, libraryAccess, libraryGroups, libraryPage } from '..';

beforeEach(() => jest.clearAllMocks());

describe('items', () => {
  it('a photo, a track, and only fields that say something', () => {
    expect(toItem('library', { id: '12', uri: 'content://m/12', name: 'a.HEIC', mime: 'image/heic', sizeBytes: 5, date: 9, folder: 'Camera', durationMs: 0, width: 4000, height: 0 }, 'photo')).toEqual({
      key: 'library:12', kind: 'photo', source: 'library', uri: 'content://m/12', name: 'a.HEIC', folder: 'Camera', mime: 'image/heic', sizeBytes: 5,
      width: 4000, modifiedAt: 9, thumbUri: 'content://m/12',
    });
    const track = toItem('library', { id: '3', uri: 'u', name: '03.mp3', title: 'Slow River', artist: 'The Pines', durationMs: 247000, locked: true }, 'audio');
    expect(track).toMatchObject({ name: 'Slow River', artist: 'The Pines', mime: 'audio/mpeg', locked: true });
    expect(track).not.toHaveProperty('thumbUri');
  });
  it('nameless files get a name from the link; unknown types are refused', () => {
    expect(toItem('files', { uri: 'content://x/document/primary%3AMovies%2FB%E1%BB%91.mp4' })).toMatchObject({ name: 'Bố.mp4', kind: 'video' });
    expect(toItem('files', { uri: 'content://x/1', mime: 'video/mp4' })).toMatchObject({ name: '1', kind: 'video', key: 'files:content://x/1' });
    expect(toItem('files', { uri: 'content://x/%E0', name: 'doc.pdf', mime: 'application/pdf' })).toBeNull();
  });
});

describe('library', () => {
  it('asks for one page, says where the next one starts', async () => {
    const page = await libraryPage({ kind: 'photo', search: '  ' });
    expect(mockNative.list).toHaveBeenCalledWith({ kind: 'photo', sort: 'newest', by: undefined, group: undefined, search: undefined, offset: 0, limit: 60 });
    expect([page.items.length, page.total, page.nextOffset]).toEqual([60, 5400, 60]);
    expect((await libraryPage({ kind: 'photo' }, 5390)).nextOffset).toBeUndefined();
  });
  it('"Cast all" stops at 5,000 and still tells the real number', async () => {
    const all = await everythingIn({ kind: 'photo', group: { by: 'folder', id: '7' } });
    expect([all.items.length, all.total]).toEqual([5000, 5400]);
    expect(new Set(all.items.map((i) => i.key)).size).toBe(5000);
    expect(mockNative.list).toHaveBeenCalledTimes(10);
  });
  it('albums', async () => {
    expect(await libraryGroups('photo', 'folder')).toEqual([{ by: 'folder', id: '7', name: 'Summer trip', detail: undefined, count: 148, newest: 1, coverUri: 'content://c' }]);
  });
  it.each([
    [{ granted: true, accessPrivileges: 'all', canAskAgain: true }, 'all'],
    [{ granted: true, accessPrivileges: 'limited', canAskAgain: true }, 'some'],
    [{ granted: false, accessPrivileges: 'limited', canAskAgain: true }, 'some'],
    [{ granted: false, accessPrivileges: 'none', canAskAgain: true }, 'ask'],
    [{ granted: false, accessPrivileges: 'none', canAskAgain: false }, 'blocked'],
  ])('access %j', async (answer, expected) => {
    mockPermission.mockResolvedValue(answer);
    expect(await libraryAccess('video')).toBe(expected);
    expect(mockPermission).toHaveBeenCalledWith(false, ['photo', 'video']);
    await askLibraryAccess('audio');
    expect(mockPermission).toHaveBeenLastCalledWith(false, ['audio']);
    expect(mockNative.refresh).toHaveBeenCalled();
  });
});

it('Files: what opens, what is refused, what will not open after a restart', async () => {
  mockPick.mockResolvedValue({ canceled: true, assets: null });
  expect(await openFromFiles()).toEqual({ items: [], refused: 0, onlyNow: [] });
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'content://1' }, { uri: 'content://2' }, { uri: 'content://3' }] });
  const files = await openFromFiles();
  expect(files.items.map((i) => [i.name, i.kind])).toEqual([['a.mkv', 'video'], ['c.mp3', 'audio']]);
  expect(files.refused).toBe(1);
  expect(files.onlyNow).toEqual(['files:content://3']);
  expect(mockPick).toHaveBeenCalledWith(expect.objectContaining({ copyToCacheDirectory: false, multiple: true }));
});

it('Share: the one that started the app, then one that comes later, nothing after leaving', async () => {
  const seen: number[] = [];
  mockNative.takeShare.mockResolvedValueOnce([{ uri: 'content://s/1', mime: 'image/jpeg' }]);
  const off = onShare((f) => seen.push(f.items.length));
  await new Promise(setImmediate);
  mockNative.takeShare.mockResolvedValueOnce([{ uri: 'content://s/1', mime: 'image/jpeg' }, { uri: 'content://s/2', mime: 'video/mp4' }]);
  mockShare.came();
  await new Promise(setImmediate);
  mockShare.came(); // nothing new
  await new Promise(setImmediate);
  off();
  expect(seen).toEqual([1, 2]);
});

it('Share on iPhone: JSON from the extension', () => {
  const json = JSON.stringify({ type: 'media', files: [{ path: '/private/a b.mov', fileName: 'a b.mov', mimeType: 'video/quicktime', fileSize: '12', duration: 3000 }, { path: '' }] });
  expect(iosShareEntries(json)).toEqual([expect.objectContaining({ uri: 'file:///private/a%20b.mov', sizeBytes: 12, durationMs: 3000, kept: true })]);
  expect(iosShareEntries('error')).toEqual([]);
});
