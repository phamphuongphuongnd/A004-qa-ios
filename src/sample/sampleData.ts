/** The sample world of product.md §8 (mockup = tests = dev build). Names, TVs and songs are made up. */
import type { MediaItem, MediaKind } from '@/media/types';
import type { TargetDevice } from '@/targets/types';

const SEC = 1000;
const MIN = 60 * SEC;
/** "Today" of the mockup. */
export const SAMPLE_NOW = Date.UTC(2026, 11, 15, 12);

const item = (key: string, kind: MediaKind, name: string, more: Partial<MediaItem> = {}): MediaItem => ({
  key: `sample:${key}`, kind, source: 'library', uri: `content://sample/${key}`, name, ...more,
});

export const SAMPLE_TVS = {
  living: [{ id: 'sample-cast-living', kind: 'cast', name: 'Living Room TV', ip: '192.168.1.40', brand: 'Google' }],
  bedroom: [{ id: 'uuid:sample-bedroom', kind: 'dlna', name: 'Bedroom Samsung', ip: '192.168.1.41', brand: 'Samsung', descriptionUrl: 'http://192.168.1.41:9197/dmr' }],
  kitchen: [
    { id: 'sample-cast-kitchen', kind: 'cast', name: 'Kitchen TV', ip: '192.168.1.42' },
    { id: 'uuid:sample-kitchen', kind: 'dlna', name: 'Kitchen TV', ip: '192.168.1.42', descriptionUrl: 'http://192.168.1.42:1234/dmr' },
  ],
  office: [{ id: 'browser', kind: 'browser', name: 'Office browser', ip: '192.168.1.43' }],
} satisfies Record<string, TargetDevice[]>;

/** Newest first, like the Library. */
export function samplePhotos(album: string, count: number, from = SAMPLE_NOW): MediaItem[] {
  const id = album.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return Array.from({ length: count }, (_, i) =>
    item(`${id}/${i + 1}`, 'photo', `IMG_${String(count - i).padStart(4, '0')}.${i % 3 ? 'jpg' : 'HEIC'}`, {
      folder: album, mime: i % 3 ? 'image/jpeg' : 'image/heic', width: i % 4 ? 4032 : 3024, height: i % 4 ? 3024 : 4032,
      sizeBytes: 2_400_000 + i * 1_000, modifiedAt: from - i * 47 * MIN,
    }),
  );
}
export const SAMPLE_ALBUMS = [
  { name: 'Summer trip', count: 148 },
  { name: "Grandma's 80th", count: 24 },
  { name: 'Camera', count: 2316 },
] as const;

const video = (key: string, name: string, durationMs: number, mime: string) =>
  item(key, 'video', name, { folder: 'Camera', durationMs, mime, width: 1920, height: 1080, sizeBytes: Math.round(durationMs * 1.5) * 1000, modifiedAt: SAMPLE_NOW - 3 * 24 * 60 * MIN });
export const SAMPLE_VIDEOS: MediaItem[] = [
  video('beach-day', 'Beach day.mp4', 48 * SEC, 'video/mp4'),
  video('birthday-cake', 'Birthday cake.mov', 135 * SEC, 'video/quicktime'),
  video('old-camcorder', 'Old camcorder.avi', 750 * SEC, 'video/x-msvideo'),
];
const song = (key: string, name: string, artist: string, durationMs: number) => item(key, 'audio', name, { artist, album: 'Demo', durationMs, mime: 'audio/mpeg' });
export const SAMPLE_SONGS: MediaItem[] = [
  song('morning-light', 'Morning Light', 'Ana Reyes', 204 * SEC),
  song('slow-river', 'Slow River', 'The Pines', 247 * SEC),
  song('night-drive', 'Night Drive', 'Kado', 178 * SEC),
];
export const SAMPLE_NAS_FILM: MediaItem = {
  key: 'sample:nas/family-film-2025', kind: 'video', source: 'mediaServer', sourceId: 'sample-nas', uri: 'http://192.168.1.5:8200/MediaItems/22.mkv',
  name: 'Family film 2025.mkv', folder: 'Movies', durationMs: 48 * MIN + 5 * SEC, mime: 'video/x-matroska', sizeBytes: 2_100_000_000,
};
/** Subtitle found next to it. */
export const SAMPLE_NAS_SUBTITLE = 'Family film 2025.en.srt';
