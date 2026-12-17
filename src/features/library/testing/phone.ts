/** A phone's library for the tests of the screens: `jest.mock('@/sources/library', () => phone.library)` and so on. */
import type { MediaItem, MediaKind } from '@/media/types';
import type { LibraryGroup, LibraryList, LibraryPage } from '@/sources/library';

const HOUR = 3_600_000;
export const NOON = new Date(2026, 11, 16, 12).getTime();

export function makePhone() {
  const p = {
    photos: 5000,
    videos: 40,
    songs: 214,
    access: 'all' as 'all' | 'some' | 'ask' | 'blocked',
    answer: 'all' as 'all' | 'some' | 'ask' | 'blocked',
    broken: false,
    /** Never answers: what is drawn meanwhile. */
    silent: false,
    groups: undefined as LibraryGroup[] | undefined,
    /** Songs are copy-protected. */
    locked: false,
  };
  const item = (kind: MediaKind, n: number): MediaItem =>
    kind === 'photo'
      ? { key: `p${n}`, kind, source: 'library', uri: `content://p/${n}`, name: `IMG_${n}.jpg`, thumbUri: `content://p/${n}`, modifiedAt: NOON - n * 12 * HOUR, folder: 'Camera', width: 4000, height: 3000, sizeBytes: 3_000_000 }
      : kind === 'video'
        ? { key: `v${n}`, kind, source: 'library', uri: `content://v/${n}`, name: `Beach day ${n}.mp4`, thumbUri: `content://v/${n}`, modifiedAt: NOON - n * 12 * HOUR, durationMs: 48_000 + n * 1000, sizeBytes: 432_000_000, folder: 'Camera' }
        : { key: `s${n}`, kind, source: 'library', uri: `content://s/${n}`, name: `Song ${n}`, artist: 'Ana Reyes', album: 'Morning Light', durationMs: 204_000, ...(p.locked ? { locked: true } : null) };
  const count = (list: LibraryList) => {
    const all = { photo: p.photos, video: p.videos, audio: p.songs }[list.kind];
    if (list.search !== undefined) return list.search.includes('nothing') ? 0 : list.kind === 'photo' ? all : Math.min(all, 2);
    return list.group ? Math.min(all, list.kind === 'photo' ? 120 : list.kind === 'video' ? 28 : 9) : all;
  };
  const answers = async <T>(value: () => T): Promise<T> => {
    if (p.silent) await new Promise(() => {});
    if (p.broken) throw new Error('library');
    return value();
  };
  const seen = () => p.access === 'all' || p.access === 'some';
  return Object.assign(p, {
    item,
    library: {
      PAGE: 60,
      MAX_QUEUE: 5000,
      libraryPage: (list: LibraryList, offset = 0, limit = 60): Promise<LibraryPage> =>
        answers(() => {
          const total = seen() ? count(list) : 0;
          const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => item(list.kind, offset + i));
          const next = offset + items.length;
          return { items, total, durationMs: list.kind === 'audio' && !offset ? total * 204_000 : undefined, nextOffset: items.length && next < total ? next : undefined };
        }),
      libraryGroups: (kind: MediaKind, by: LibraryGroup['by'], search?: string): Promise<LibraryGroup[]> =>
        answers(() =>
          !seen() || search?.includes('nothing')
            ? []
            : (p.groups ?? [
                { by, id: `${kind}-trip`, name: kind === 'audio' ? 'Ana Reyes' : 'Summer trip', count: 148, newest: 5, coverUri: 'content://cover' },
                { by, id: `${kind}-none`, name: '', count: 1, newest: 4 },
              ]),
        ),
      libraryAccess: async () => p.access,
      askLibraryAccess: async () => (p.access = p.answer),
      changeSelection: async () => void (p.photos = 12),
    },
  });
}
