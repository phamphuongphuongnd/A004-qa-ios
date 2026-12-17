/** The real files in assets/test-tv: what every TV plays, and small. */
import { readFileSync } from 'fs';
import { join } from 'path';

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
