import { dayBucket, formatClock, formatDate, formatLength, formatMonth, formatSize, fraction, subtitleOf } from '../format';
import { addedText, countsLine, spokenItem } from '../say';

const at = (...d: [number, number, number, number?]) => new Date(...d).getTime();

it('times, lengths, sizes as product.md writes them', () => {
  expect([0, 760_000, 2_885_000, 5_530_000, 48_900, undefined].map((ms) => formatClock(ms))).toEqual(['0:00', '12:40', '48:05', '1:32:10', '0:48', '--:--']);
  expect([48_000_000, 2_040_000, 7_200_000, 20_000, 0].map(formatLength)).toEqual(['13 h 20 min', '34 min', '2 h', '20 s', '']);
  expect([812 * 1024, 4.2 * 1024 ** 2, 412 * 1024 ** 2, 4.5 * 1024 ** 3].map(formatSize)).toEqual(['812 KB', '4.2 MB', '412 MB', '4.5 GB']);
});

it('dates: the system writes them', () => {
  expect(formatMonth(at(2026, 11, 6))).toBe('December 2026');
  expect(formatDate(at(2026, 11, 15))).toBe('Dec 15, 2026');
  const now = at(2026, 11, 16, 0);
  expect([at(2026, 11, 16, 9), at(2026, 11, 15, 23), at(2026, 11, 14, 23)].map((d) => dayBucket(d, now))).toEqual(['today', 'yesterday', null]);
});

it('how far: never outside the bar, also with a length nobody knows', () => {
  expect([fraction(5, 10), fraction(20, 10), fraction(-1, 10), fraction(5, undefined), fraction(5, 0)]).toEqual([0.5, 1, 0, 0, 0]);
});

it('counts: one, many, thousands, both kinds', () => {
  expect(countsLine({ photo: 1 })).toBe('1 photo');
  expect(countsLine({ photo: 2316 })).toBe('2,316 photos');
  expect(countsLine({ photo: 120, video: 28 })).toBe('120 photos · 28 videos');
  expect(countsLine({})).toBe('');
});

it('an item: under its name, and spoken', () => {
  const song = { key: 'k', kind: 'audio', source: 'library', uri: 'u', name: 'Slow River', artist: 'The Pines', durationMs: 247_000 } as const;
  expect(subtitleOf(song)).toBe('The Pines · 4:07');
  expect(subtitleOf({ kind: 'video', folder: 'Home NAS' })).toBe('Home NAS');
  expect(spokenItem(song, { favorite: true, playing: true })).toBe('Slow River, Music, 4:07, The Pines, Playing now, Favorite');
});

it('the toast after adding', () => {
  expect((['all', 'part', 'full', 'locked'] as const).map((f) => addedText(f, 'queue'))).toEqual([
    'Added to queue', 'Only the first 5,000 items were added.', 'The queue is full (5,000 items).', 'None of these tracks can be cast.',
  ]);
  expect([addedText('all', 'playlist'), addedText('full', 'playlist')]).toEqual(['Added to playlist', 'This playlist is full (5,000 items).']);
});
