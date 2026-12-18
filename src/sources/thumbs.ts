/**
 * Small pictures of the phone's photos and films for grids, rows and blurred backgrounds. Android 10 and later keep one
 * for every file; a grid that decodes the 12 MP photos themselves leaves cells empty for seconds when it is flung on a
 * slow phone (P-03). `thumbUri` stays what it is (stored in favorites, playlists and the queue, sent to the TV): only what
 * is drawn small asks here.
 */
import { nativeLibrary } from './native';

/** content://media/external/images/media/123 · content://media/external_primary/video/media/9 */
const MEDIA = /^content:\/\/media\/external[^/]*\/(images|video)\/media\/(\d+)$/;

/** `undefined` = not asked yet; null = no small pictures (iPhone, Android 7–9, an app from before). */
let base: string | null | undefined;
function thumbBase(): string | null {
  if (base === undefined) {
    try {
      base = nativeLibrary().thumbBase?.() ?? null;
    } catch {
      base = null;
    }
  }
  return base;
}

/** The small picture of `uri` when the phone keeps one, otherwise `uri` itself. */
export function smallPicture<T extends string | null | undefined>(uri: T): T | string {
  const found = uri ? MEDIA.exec(uri) : null;
  const from = found && thumbBase();
  return from ? `${from}${found[1] === 'images' ? 'photo' : 'video'}/${found[2]}` : uri;
}

/**
 * A placeholder of expo-image, or nothing. Placeholders are decoded at full size (PlaceholderDownsampleStrategy): a photo
 * of 8000 × 6000 there is a bitmap of 192 MB, and drawing it crashed the app (Q1-03). So only the system's small picture.
 */
export function smallPlaceholder(uri: string | null | undefined): { uri: string } | undefined {
  const small = smallPicture(uri);
  return small && small !== uri ? { uri: small } : undefined;
}

/** Tests: what the phone answers. */
export const setThumbBase = (value: string | null | undefined) => void (base = value);
