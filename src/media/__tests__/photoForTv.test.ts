import type { MediaItem } from '../types';

const mockRender = jest.fn(async (_uri: string, name: string) => ({ uri: `file:///cache/tv-photos/${name}.jpg`, width: 1440, height: 1080 }));
const mockDeleted: string[] = [];
let mockHead = new Uint8Array(0);
jest.mock('expo', () => ({
  requireNativeModule: () => ({
    open: async () => ({ id: 1, size: mockHead.length }),
    read: async (_: number, p: number, n: number) => mockHead.subarray(p, p + n),
    close: async () => undefined,
    renderPhoto: mockRender,
  }),
}));
jest.mock('expo-file-system', () => {
  class Node {
    path: string;
    exists = true;
    constructor(...parts: string[]) {
      this.path = parts.join('/');
    }
    delete() {
      mockDeleted.push(this.path);
    }
  }
  return { File: Node, Directory: Node, Paths: { cache: 'cache' } };
});

// eslint-disable-next-line import/first
import { photoForTv } from '../photo';

const photo = (n: number, name = `IMG_${n}.HEIC`): MediaItem => ({ key: `library:${n}`, kind: 'photo', source: 'library', uri: `content://${n}`, name });
const smallJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 2, 0, 3, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xda]);

beforeEach(() => {
  mockRender.mockClear();
  mockDeleted.length = 0;
});

it('HEIC becomes a JPEG of its own each time, and only that copy is deleted', async () => {
  const [a, b] = await Promise.all([photoForTv(photo(1), 'standard'), photoForTv(photo(1), 'high', 90)]);
  expect(a).toMatchObject({ mime: 'image/jpeg', fileName: 'IMG_1.jpg', width: 1440 });
  expect(a.uri).not.toBe(b.uri);
  expect(mockRender.mock.calls.map((c) => c.slice(2))).toEqual([[1920, 1080, 0], [3840, 2160, 90]]);
  expect(mockDeleted).toEqual(['cache/tv-photos']); // left over from the last run
  a.discard();
  expect(mockDeleted.slice(1)).toEqual([a.uri.replace('file:///', '')]);
});

it('a small upright JPEG is sent untouched and never deleted; turned it is a copy', async () => {
  mockHead = smallJpeg;
  const p = await photoForTv(photo(2, 'a.jpg'), 'standard');
  expect(p).toMatchObject({ uri: 'content://2', mime: 'image/jpeg', fileName: 'a.jpg', width: 768, height: 512 });
  p.discard();
  expect(mockDeleted).toEqual([]);
  expect(mockRender).not.toHaveBeenCalled();
  await photoForTv(photo(2, 'a.jpg'), 'standard', 90);
  expect(mockRender).toHaveBeenCalledTimes(1);
});

it('one at a time; a failure or a cancelled one does not hold up the next', async () => {
  mockRender.mockRejectedValueOnce(new Error('off'));
  const stop = new AbortController();
  stop.abort(new Error('cancelled'));
  const all = await Promise.allSettled([photoForTv(photo(3), 'standard'), photoForTv(photo(4), 'standard', 0, stop.signal), photoForTv(photo(5), 'standard')]);
  expect(all.map((r) => r.status)).toEqual(['rejected', 'rejected', 'fulfilled']);
  expect(mockRender).toHaveBeenCalledTimes(2);
});
