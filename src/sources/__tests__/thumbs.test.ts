/** P-03: grids draw the system's small pictures, never the 12 MP photo; what is stored and cast keeps the file itself. */
import { setThumbBase, smallPicture } from '../thumbs';

const BASE = 'content://app.thumbs/';
afterEach(() => setThumbBase(undefined));

it('photos and films of the library get the small picture of the same file', () => {
  setThumbBase(BASE);
  expect(smallPicture('content://media/external/images/media/123')).toBe(`${BASE}photo/123`);
  expect(smallPicture('content://media/external_primary/video/media/9')).toBe(`${BASE}video/9`);
});

it('everything else stays as it is', () => {
  setThumbBase(BASE);
  for (const uri of ['content://media/external/audio/albumart/7', 'content://com.android.providers.downloads/document/5', 'file:///sdcard/a.jpg', 'http://10.0.0.2/a.jpg', 'ph://ABC', '', undefined, null]) {
    expect(smallPicture(uri)).toBe(uri);
  }
});

it('a phone without small pictures (iPhone, Android 7–9, an app from before): the file itself', () => {
  setThumbBase(null);
  expect(smallPicture('content://media/external/images/media/123')).toBe('content://media/external/images/media/123');
  setThumbBase(undefined); // asks the app: here there is none
  expect(smallPicture('content://media/external/images/media/123')).toBe('content://media/external/images/media/123');
});
