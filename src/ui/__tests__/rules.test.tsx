/** Layout rules, tabs, toast floor, and what must not be in the source. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { dialogButtonsStacked, dialogMaxHeight } from '../dialogLayout';
import { sheetRoom } from '../keyboard';
import { atLeastScale, cardColumns, cellWidth, photoColumns, stackRows } from '../layout';
import { tabBarState, type TabBarProps } from '../navigation';
import { partAt } from '../useSlider';
import { holdToastFloor, toasts } from '../toasts';

jest.mock('expo-router', () => ({}));

const UI = join(__dirname, '..');

it('the phone says 1.2999999 for 1.3', () => {
  expect([atLeastScale(1.2999999523, 1.3), stackRows(1.15)]).toEqual([true, false]);
});

it('columns: 3 photos on phones, 2 with big text, more on tablets; cells end inside the edge', () => {
  expect([photoColumns(360, 1), photoColumns(320, 1.3), photoColumns(360, 2), photoColumns(1136, 1)]).toEqual([3, 3, 2, 7]);
  expect([cardColumns(360, 1), cardColumns(360, 2)]).toEqual([2, 1]);
  expect(cellWidth(360, 3, 3) * 3 + 6).toBeLessThanOrEqual(360);
});

it('dialog and sheet: inside the window, buttons under each other when two do not fit (A009 B-106)', () => {
  expect(dialogMaxHeight(667, { top: 20, bottom: 0 })).toBe(615);
  expect([dialogButtonsStacked(1, 320), dialogButtonsStacked(1.3, 400), dialogButtonsStacked(1, 270)]).toEqual([false, true, true]);
  expect(sheetRoom(667, 0, { top: 20, bottom: 0 }).maxHeight).toBeLessThanOrEqual(647);
});

it('the finger on a bar: both ends are reachable, with a knob or without', () => {
  expect([partAt(0, 318, 18), partAt(159, 318, 18), partAt(400, 318, 18), partAt(50, 100), partAt(10, 0, 18)]).toEqual([0, 0.5, 1, 0.5, 0]);
});

it('tab bar: goes to another tab, not again to the one in front; hidden while a selection is on', () => {
  const navigateToTab = jest.fn();
  const routes = ['index', 'saved', 'remote', 'settings'].map((name) => ({ key: `${name}-1`, name }));
  const props = (display?: 'none') =>
    ({ state: { index: 1, routes }, descriptors: { 'saved-1': { options: { tabBarStyle: display && { display } } } }, emitter: { emit: () => ({ defaultPrevented: false }) }, navigateToTab }) as unknown as TabBarProps;
  const bar = tabBarState(props());
  expect([bar.active, bar.hidden]).toEqual(['saved', false]);
  bar.go('saved');
  expect(navigateToTab).not.toHaveBeenCalled();
  bar.go('remote');
  expect(navigateToTab).toHaveBeenCalledWith('remote-1');
  expect(tabBarState(props('none')).hidden).toBe(true);
});

it('the toast floor: the newest screen counts, also when it came before the old one left', () => {
  const offTabs = holdToastFloor(140);
  const offAlbum = holdToastFloor(84);
  offTabs();
  expect(toasts.floor()).toBe(84);
  offAlbum();
  offAlbum();
  expect(toasts.floor()).toBe(0);
});

describe('source', () => {
  const files = readdirSync(UI)
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => ({ f, src: readFileSync(join(UI, f), 'utf8') }));
  const having = (re: RegExp) => files.filter(({ src }) => re.test(src)).map(({ f }) => f);
  it('colours come from tokens.ts, only shadows are written where they are', () => expect(having(/#[0-9a-fA-F]{3,8}['"]|(?<!Shadow[^\n]*)(?<!textShadowColor: ')rgba?\(/).filter((f) => f !== 'tokens.ts')).toEqual([]));
  it('fonts come from theme.ts', () => expect(having(/fontFamily:\s*['"]/)).toEqual([]));
  it('no English in the code: words live in src/i18n', () => expect(having(/accessibility(Label|Hint)="/)).toEqual([]));
  it('no hitSlop: TalkBack does not see it (A008 B-75)', () => expect(having(/hitSlop=/)).toEqual([]));
  it('never reads the database: screens pass data in', () => expect(having(/from '@\/db/)).toEqual([]));
  /** expo-router takes `src/app` as its root before `app/`: with that folder the app starts with no screens at all. */
  it('there is no src/app', () => expect(readdirSync(join(UI, '..'))).not.toContain('app'));
});
