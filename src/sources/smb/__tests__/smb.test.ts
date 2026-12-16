import type { MediaItem } from '@/media/types';

import { joinPath, parseSmbAddress, smbUri } from '../address';
import { SmbSource, type SmbFolder, type TVBeamSmbNative } from '../smb';

jest.mock('expo-secure-store', () => ({}));

const NAS: SmbFolder = { id: 'f1', name: 'NAS', host: '192.168.1.5:1445', share: 'Media', path: 'Movies', userName: 'anna' };

function setup(list: (path: string) => unknown = () => []) {
  const store = new Map<string, string>();
  const native = {
    mount: jest.fn(async (..._args: unknown[]) => {}),
    unmount: jest.fn(async () => {}),
    check: jest.fn(async () => {}),
    list: jest.fn(async (_id: string, path: string) => list(path)),
  };
  const smb = new SmbSource(native as unknown as TVBeamSmbNative, {
    get: async (k) => store.get(k) ?? null,
    set: async (k, v) => void store.set(k, v),
    remove: async (k) => void store.delete(k),
  });
  return { smb, native, store };
}

it('understands every way to write an address', () => {
  expect(parseSmbAddress(' 192.168.1.20 ')).toEqual({ host: '192.168.1.20', port: 445 });
  expect(parseSmbAddress('\\\\NAS\\Movies\\2026\\Trip')).toEqual({ host: 'NAS', port: 445, share: 'Movies', path: '2026/Trip' });
  expect(parseSmbAddress('smb://nas.local:1445/')).toEqual({ host: 'nas.local', port: 1445 });
  expect(['', 'smb://', 'a b', 'anna@nas', 'nas:99999', 'nas:'].map(parseSmbAddress)).toEqual([null, null, null, null, null, null]);
});

it('lists folders and media by name, with stable keys and nothing secret in them', async () => {
  const { smb, native, store } = setup(() => [
    ['Trip 10', true, 0, 0],
    ['Trip 2', true, 0, 0],
    ['@eaDir', true, 0, 0],
    ['.hidden.mp4', false, 1, 1],
    ['notes.txt', false, 1, 1],
    ['Kỳ nghỉ & biển #1.MKV', false, 5_000_000_000, 1_700_000_000_000],
    ['a.jpg', false, 3, 4],
  ]);
  store.set('smb.f1', 'secret');
  const r = await smb.list(NAS, 'Trip 1');
  expect(native.list).toHaveBeenCalledWith('f1', 'Movies/Trip 1');
  expect(native.mount).toHaveBeenCalledWith('f1', '192.168.1.5', 1445, 'Media', 'anna', 'secret');
  expect(r.folders).toEqual([{ name: 'Trip 2', path: 'Trip 1/Trip 2' }, { name: 'Trip 10', path: 'Trip 1/Trip 10' }]);
  expect(r.items.map((i) => i.name)).toEqual(['a.jpg', 'Kỳ nghỉ & biển #1.MKV']);
  expect(r.items[1]).toEqual<MediaItem>({
    key: 'smb:f1/Movies/Trip 1/Kỳ nghỉ & biển #1.MKV',
    uri: `smb://f1/Movies/Trip%201/${encodeURIComponent('Kỳ nghỉ & biển #1.MKV')}`,
    kind: 'video',
    source: 'smb',
    sourceId: 'f1',
    name: 'Kỳ nghỉ & biển #1.MKV',
    folder: 'Trip 1',
    mime: 'video/x-matroska',
    sizeBytes: 5_000_000_000,
    modifiedAt: 1_700_000_000_000,
  });
  expect(JSON.stringify(r)).not.toMatch(/secret|anna|192\.168/);
  await smb.list(NAS);
  expect(native.mount).toHaveBeenCalledTimes(1);
});

it('keeps the password only in the secure store', async () => {
  const { smb, native, store } = setup();
  await smb.savePassword('f1', 'p1');
  expect([...store]).toEqual([['smb.f1', 'p1']]);
  await smb.mount(NAS);
  await smb.savePassword('f1', 'p2'); // edited: the next use signs in again
  await smb.mount(NAS);
  expect(native.mount.mock.calls.map((c) => c[5])).toEqual(['p1', 'p2']);
  await smb.forget('f1');
  expect([store.size, native.unmount.mock.calls.length]).toEqual([0, 3]);
  await smb.mount({ ...NAS, userName: null });
  expect(native.mount).toHaveBeenLastCalledWith('f1', '192.168.1.5', 1445, 'Media', null, '');
});

it.each(['unreachable', 'signIn', 'noAccess', 'shareMissing', 'notFound'])('passes on %s', async (code) => {
  const { smb, native } = setup(() => {
    throw Object.assign(new Error('x'), { code });
  });
  await expect(smb.list(NAS)).rejects.toMatchObject({ name: 'SourceError', code });
  native.check.mockRejectedValue(Object.assign(new Error('x'), { code }));
  await expect(smb.check(NAS, 'p')).rejects.toMatchObject({ code });
});

it('is not on the iPhone', async () => {
  const smb = new SmbSource(null, { get: async () => null, set: async () => {}, remove: async () => {} });
  expect(smb.available).toBe(false);
  await expect(smb.list(NAS)).rejects.toMatchObject({ code: 'notOnThisPhone' });
  await smb.forget('f1');
});

it('finds subtitles next to a video', async () => {
  const { smb, native } = setup(() => [
    ['v.mp4', false, 1, 1],
    ['v.vi.srt', false, 1, 1],
    ['v.srt', false, 1, 1],
    ['other.srt', false, 1, 1],
  ]);
  const [item] = (await smb.list(NAS, 'A')).items;
  expect(await smb.subtitles(NAS, item)).toEqual([
    { uri: 'smb://f1/Movies/A/v.srt', name: 'v.srt', mime: 'text/srt', language: undefined },
    { uri: 'smb://f1/Movies/A/v.vi.srt', name: 'v.vi.srt', mime: 'text/srt', language: 'vi' },
  ]);
  expect(native.list).toHaveBeenLastCalledWith('f1', 'Movies/A');
});

it('paths', () => {
  expect(joinPath('/a\\b/', '', 'c')).toBe('a/b/c');
  expect(smbUri('id', 'a b/ü#?.mp4')).toBe('smb://id/a%20b/%C3%BC%23%3F.mp4');
});
