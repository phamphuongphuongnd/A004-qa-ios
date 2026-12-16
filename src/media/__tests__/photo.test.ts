import { exifOrientation, readJpeg } from '../jpeg';
import { fitScreen, sendAsIs, uprightSize } from '../photoPlan';
import { memoryReader } from '../reader';
import { be, bytes } from '../testing/build';

/** Exif block with Make (text) before Orientation, in either byte order. */
function exif(orientation: number, little = false) {
  const n = (v: number, size: number) => (little ? be(v, size).reverse() : be(v, size));
  const make = [...n(0x10f, 2), ...n(2, 2), ...n(4, 4), 0x61, 0x62, 0x63, 0];
  const turn = [...n(0x112, 2), ...n(3, 2), ...n(1, 4), ...n(orientation, 2), ...n(0, 2)];
  return bytes('Exif\0\0', little ? 'II' : 'MM', n(42, 2), n(8, 4), n(2, 2), make, turn, n(0, 4));
}
const segment = (marker: number, body: Uint8Array) => bytes(0xff, marker, be(body.length + 2, 2), body);
const jpeg = (width: number, height: number, { orientation = 0, sof = 0xc0, components = 3, little = false } = {}) =>
  bytes(
    [0xff, 0xd8],
    segment(0xe0, bytes('JFIF\0', new Uint8Array(9))),
    ...(orientation ? [segment(0xe1, exif(orientation, little))] : []),
    segment(0xe2, new Uint8Array(60_000)),
    segment(0xe2, new Uint8Array(60_000)),
    0xff,
    segment(sof, bytes(8, be(height, 2), be(width, 2), components, new Uint8Array(9))),
    [0xff, 0xda],
  );
const info = (b: Uint8Array) => readJpeg(memoryReader(b));

describe('JPEG header', () => {
  it('size and orientation, both byte orders, past large colour profiles', async () => {
    for (const little of [false, true]) {
      for (let orientation = 1; orientation <= 8; orientation++) {
        const expected = { width: 4000, height: 3000, orientation, progressive: false, components: 3 };
        expect(await info(jpeg(4000, 3000, { orientation, little }))).toEqual(expected);
      }
    }
  });
  it('no Exif, odd Exif, progressive, not a JPEG', async () => {
    expect((await info(jpeg(10, 20)))!.orientation).toBe(1);
    expect(exifOrientation(bytes('Exif\0\0MM'))).toBe(1);
    expect(exifOrientation(exif(77))).toBe(1);
    expect((await info(jpeg(10, 20, { sof: 0xc2 })))!.progressive).toBe(true);
    expect(await info(bytes([0x89], 'PNG....'))).toBeNull();
    expect(await info(jpeg(10, 20).subarray(0, 100))).toBeNull();
  });
});

describe('what the TV gets', () => {
  const plain = { width: 1600, height: 900, orientation: 1, progressive: false, components: 3 };
  it('only a plain upright JPEG that fits goes as it is', () => {
    expect(sendAsIs(plain, 'standard', 0)).toBe(true);
    expect(sendAsIs(null, 'standard', 0)).toBe(false); // HEIC, PNG, RAW…
    expect(sendAsIs({ ...plain, orientation: 6 }, 'standard', 0)).toBe(false);
    expect(sendAsIs({ ...plain, progressive: true }, 'standard', 0)).toBe(false);
    expect(sendAsIs({ ...plain, components: 4 }, 'standard', 0)).toBe(false);
    expect(sendAsIs(plain, 'standard', 90)).toBe(false);
    expect(sendAsIs({ ...plain, width: 3000, height: 1600 }, 'standard', 0)).toBe(false);
    expect(sendAsIs({ ...plain, width: 3000, height: 1600 }, 'high', 0)).toBe(true);
  });
  it('turning: Exif and the user both count', () => {
    const stored = { width: 4000, height: 3000 };
    const upright = { width: 3000, height: 4000 };
    expect(uprightSize(stored, 1, 0)).toEqual(stored);
    expect(uprightSize(stored, 3, 0)).toEqual(stored);
    expect(uprightSize(stored, 6, 0)).toEqual(upright);
    expect(uprightSize(stored, 8, 270)).toEqual(stored);
    expect(uprightSize(stored, 1, 90)).toEqual(upright);
    expect(uprightSize(stored, 6, 180)).toEqual(upright);
  });
  it('fits the screen without enlarging', () => {
    expect(fitScreen({ width: 4000, height: 3000 }, 'standard')).toEqual({ width: 1440, height: 1080 });
    expect(fitScreen({ width: 3000, height: 4000 }, 'high')).toEqual({ width: 1620, height: 2160 });
    expect(fitScreen({ width: 12000, height: 100 }, 'standard')).toEqual({ width: 1920, height: 16 });
    expect(fitScreen({ width: 640, height: 480 }, 'high')).toEqual({ width: 640, height: 480 });
    expect(fitScreen({ width: 50000, height: 1 }, 'standard')).toEqual({ width: 1920, height: 1 });
  });
});
