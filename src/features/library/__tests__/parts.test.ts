/** Months, choosing, search, details: plain functions, with 5,000 items where it counts. */
import { codecName, formatName } from '@/media/names';
import type { MediaItem } from '@/media/types';
import type { LibraryGroup } from '@/sources/library';
import * as format from '@/ui/format';

import { detailRows } from '../details';
import { groupName, sortGroups } from '../groups';
import { gridRows } from '../rows';
import { boldParts, withSearch } from '../search';
import { chooseAll, chosenCount, chosenItems, isChosen, toggle, type MaybeSelection } from '../selection';

jest.mock('@/sources/library', () => ({}));

const photo = (n: number, at?: number): MediaItem => ({ key: `p${n}`, kind: 'photo', source: 'library', uri: `u${n}`, name: `IMG_${n}.jpg`, modifiedAt: at });
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();

describe('months', () => {
  it('one header per month, sticky, and the place in the list without them', () => {
    const { rows, months } = gridRows([photo(0, at(2026, 12, 31)), photo(1, at(2026, 12, 1)), photo(2, at(2026, 11, 30)), photo(3), photo(4, at(2025, 11, 3))], 'newest');
    expect(rows.map((r) => (r.type === 'month' ? r.title : r.index))).toEqual(['December 2026', 0, 1, 'November 2026', 2, 3, 'November 2025', 4]);
    expect(months).toEqual([0, 3, 6]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });
  it('none by name or size, none for photos without a date', () => {
    expect(gridRows([photo(0, at(2026, 12, 1))], 'name').months).toEqual([]);
    expect(gridRows([photo(0), photo(1)], 'newest').months).toEqual([]);
  });
  it('5,000 photos: the month is written once each, quickly', () => {
    const spy = jest.spyOn(format, 'formatMonth');
    const many = Array.from({ length: 5000 }, (_, i) => photo(i, at(2026, 12, 16) - i * 12 * 3_600_000));
    const t = performance.now();
    const { rows, months } = gridRows(many, 'newest');
    expect(performance.now() - t).toBeLessThan(100);
    expect(rows.length).toBe(5000 + months.length);
    expect(spy).toHaveBeenCalledTimes(months.length);
    expect(months.length).toBe(83);
  });
});

describe('choosing', () => {
  const list = Array.from({ length: 5000 }, (_, i) => photo(i));
  const tap = (s: MaybeSelection, ...n: number[]) => n.reduce((x, i) => toggle(x, list[i]!, list.length), s);
  it('in the order of the list, not of the taps; the last one taken away ends it', () => {
    const s = tap(null, 40, 3, 7, 3)!;
    expect(chosenCount(s, 5000)).toBe(2);
    expect(chosenItems(s, list).map((i) => i.key)).toEqual(['p7', 'p40']);
    expect(tap(s, 7, 40)).toBeNull();
  });
  it('"Select all", then two taken out', () => {
    const s = tap(chooseAll(), 0, 4999)!;
    expect([chosenCount(s, 5000), isChosen(s, 'p0'), isChosen(s, 'p1')]).toEqual([4998, false, true]);
    expect(chosenItems(s, list)).toHaveLength(4998);
    expect(chosenCount(tap(s, 0)!, 5000)).toBe(4999);
  });
  it('a chosen photo that a refresh pushed off the list is kept', () => {
    expect(chosenItems(tap(null, 4999, 1)!, list.slice(0, 60)).map((i) => i.key)).toEqual(['p1', 'p4999']);
  });
  it('taking every item out one by one ends "Select all" too', () => {
    expect(toggle(toggle(chooseAll(), list[0]!, 2), list[1]!, 2)).toBeNull();
  });
});

describe('search', () => {
  it.each([
    ['Beach day.mp4', 'beach', '[Beach] day.mp4'],
    ['Kỳ nghỉ Đà Lạt', 'da lat', 'Kỳ nghỉ [Đà] [Lạt]'],
    ['Kỳ nghi', 'ky', '[Kỳ] nghi'],
    ['day at the beach', 'beach day', '[day] at the [beach]'],
    ['IMG_1.jpg', 'x', 'IMG_1.jpg'],
    ['🎂 cake', 'cake', '🎂 [cake]'],
    ['aaa', 'a', '[aaa]'],
    ['abc', '  ', 'abc'],
  ])('%s, "%s"', (name, query, expected) => {
    expect(boldParts(name, query).map((p) => (p.hit ? `[${p.text}]` : p.text)).join('')).toBe(expected);
  });
  it('recent: newest first, no repeats, five', () => {
    const six = ['a', 'b', 'c', 'd', 'e', ' B '].reduce<readonly string[]>(withSearch, []);
    expect(six).toEqual(['B', 'e', 'd', 'c', 'a']);
    expect(withSearch(six, 'f')).toEqual(['f', 'B', 'e', 'd', 'c']);
    expect(withSearch(six, '  ')).toBe(six);
  });
});

it('albums in the chosen order, and names for the nameless', () => {
  const g = (name: string, count: number, newest: number): LibraryGroup => ({ by: 'folder', id: name, name, count, newest });
  const all = [g('', 3, 9), g('Trip 10', 1, 5), g('trip 2', 8, 7)];
  expect(sortGroups(all, 'newest').map((x) => x.newest)).toEqual([9, 7, 5]);
  expect(sortGroups(all, 'oldest').map((x) => x.newest)).toEqual([5, 7, 9]);
  expect(sortGroups(all, 'largest').map((x) => x.count)).toEqual([8, 3, 1]);
  expect(sortGroups(all, 'name').map((x) => x.name)).toEqual(['trip 2', 'Trip 10', '']);
  expect([groupName(all[0]!), groupName({ by: 'artist', name: '' }), groupName({ by: 'album', name: '' }), groupName(all[1]!)]).toEqual(['Phone storage', 'Unknown artist', 'Unknown album', 'Trip 10']);
});

describe('Details', () => {
  const mov: MediaItem = { key: 'v', kind: 'video', source: 'library', uri: 'u', name: 'Birthday cake.mov', durationMs: 135_000, width: 3840, height: 2160, sizeBytes: 412 * 1024 * 1024, modifiedAt: at(2026, 12, 6), folder: 'Camera' };
  const lines = (i: MediaItem, p: Parameters<typeof detailRows>[1]) => detailRows(i, p).map((r) => `${r.label}: ${r.value}`);
  it('a video', () => {
    expect(lines(mov, { container: 'mov', videoCodec: 'hevc', audio: [{ codec: 'aac' }], subtitles: [] })).toEqual([
      'Name: Birthday cake.mov', 'Type: Video, 2:15', 'Format: MOV · HEVC (H.265) · AAC', 'Picture: 3840 × 2160', 'Size: 412 MB', 'Date: Dec 6, 2026', 'Folder: Camera',
    ]);
  });
  it('a photo outside every folder, a track that says nothing about itself', () => {
    expect(lines({ ...photo(1), name: 'a.HEIC' }, null)).toEqual(['Name: a.HEIC', 'Type: Photo', 'Format: HEIC', 'Folder: Phone storage']);
    expect(lines({ key: 'm', kind: 'audio', source: 'files', uri: 'u', name: 'x', mime: 'audio/mpeg' }, null)).toEqual(['Name: x', 'Type: Music', 'Format: MP3']);
  });
  it('codecs nobody knows are left out; nothing is said twice', () => {
    expect([codecName('unknown'), codecName('protected'), codecName('eac3'), codecName('flac')]).toEqual([undefined, undefined, 'E-AC-3', 'FLAC']);
    expect(formatName({ name: 'a.mp3' }, { container: 'mp3', audio: [{ codec: 'mp3' }], subtitles: [] })).toBe('MP3');
  });
});
