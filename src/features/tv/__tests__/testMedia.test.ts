/** The real files in assets/test-tv: what every TV plays, and small. */
import { readFileSync } from 'fs';
import { join } from 'path';
import { loadTestMedia } from '../testMedia';

const read = (f: string) => readFileSync(join(__dirname, '..', '..', '..', '..', 'assets', 'test-tv', f));

it('photo: JPEG; sound: MP3; all three under 1.5 MB', () => {
  expect(read('photo.jpg').subarray(0, 3).toString('hex')).toBe('ffd8ff');
  const mp3 = read('sound.mp3');
  expect(mp3.subarray(0, 3).toString() === 'ID3' || (mp3[0] === 0xff && (mp3[1]! & 0xe0) === 0xe0)).toBe(true);
  expect(['photo.jpg', 'video.mp4', 'sound.mp3'].reduce((n, f) => n + read(f).length, 0)).toBeLessThan(1_500_000);
});
it('video: H.264 up to level 4.1 + AAC, its index before the pictures, not in fragments', () => {
  const mp4 = read('video.mp4');
  const at = (s: string) => mp4.indexOf(s, 0, 'latin1');
  expect(at('moov')).toBeGreaterThan(0);
  expect(at('moov')).toBeLessThan(at('mdat'));
  expect(at('moof')).toBe(-1);
  expect(at('mp4a')).toBeGreaterThan(0);
  const avc = at('avcC');
  expect([66, 77, 100]).toContain(mp4[avc + 5]);
  expect(mp4[avc + 7]).toBeLessThanOrEqual(41);
});

/**
 * expo-asset in an Android release build: a picture (it has a size) is a drawable resource, given back as its bare
 * name and already "downloaded"; a film or a song is copied into the cache on downloadAsync.
 */
jest.mock('expo-asset', () => {
  class MockAsset {
    localUri: string | null = null;
    downloaded = false;
    file: string;
    constructor(file: string, picture: boolean) {
      this.file = file;
      if (picture) {
        this.localUri = `assets_testtv_${file}`;
        this.downloaded = true;
      }
    }
    async downloadAsync() {
      if (!this.downloaded) this.localUri = `file:///data/cache/ExponentAsset-${this.file}`;
      this.downloaded = true;
      return this;
    }
  }
  return {
    Asset: {
      fromModule: (m: unknown) => {
        const name = String((m as { testUri?: string }).testUri ?? m).replace(/.*\//, '');
        return new MockAsset(name, /\.(jpg|png)$/.test(name));
      },
    },
  };
});

it('every test file is a real file the phone can serve, the photo too (Q3a-01)', async () => {
  const media = await loadTestMedia();
  for (const kind of ['photo', 'video', 'audio'] as const) expect(media[kind].uri).toMatch(/^file:\/\/\/data\/cache\/ExponentAsset-/);
  expect(media.photo).toMatchObject({ kind: 'photo', mime: 'image/jpeg', uri: 'file:///data/cache/ExponentAsset-photo.jpg' });
});
