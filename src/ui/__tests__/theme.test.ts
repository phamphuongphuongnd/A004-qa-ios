/** Words ≥ 4.5 : 1, icons and outlines of controls ≥ 3 : 1, in both themes. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SHADE } from '../Stage';
import { DARK, FONT_FILES, LIGHT, TYPE, type ColorName, type Colors } from '../tokens';

jest.mock('expo-router', () => ({}));

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const over = (top: number[], part: number, under: number[]) => top.map((v, i) => v * part + under[i]! * (1 - part));
const light = (c: number[]) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};
const failing = (c: Colors, pairs: readonly (readonly [ColorName, ColorName])[], least: number) =>
  pairs.map(([a, b]) => `${a} on ${b}: ${contrast(rgb(c[a]), rgb(c[b])).toFixed(2)}`).filter((_, i) => contrast(rgb(c[pairs[i]![0]]), rgb(c[pairs[i]![1]])) < least);

const THEMES = [['light', LIGHT], ['dark', DARK]] as const;
const WORDS = [
  ...(['bg', 'surface', 'surface2'] as const).flatMap((on) => [['ink', on], ['ink2', on]] as const),
  ['ink3', 'bg'], ['ink3', 'surface'], ['accent', 'bg'], ['accent', 'surface'], ['accent', 'accentSoft'], ['onAccentSoft', 'accentSoft'], ['onPrimary', 'primary'], ['onInk', 'ink'], ['ink', 'segment'],
  ['warning', 'warningSoft'], ['onWarningSoft', 'warningSoft'], ['error', 'bg'], ['error', 'surface'], ['onErrorSoft', 'errorSoft'],
  ['onPlayer', 'player'], ['onPlayer2', 'player'], ['accentOnDark', 'player'], ['warningOnDark', 'player'], ['onWarnOnPhoto', 'warnOnPhoto'], ['onPhoto', 'tickOnPhoto'],
] as const;
const SIGNS = [
  ['primary', 'bg'], ['primary', 'surface'], ['control', 'bg'], ['control', 'surface'], ['onPrimary', 'control'], ['error', 'errorSoft'], ['warning', 'surface'], ['online', 'surface'], ['online', 'bg'], ['offline', 'surface'],
] as const;
it.each(THEMES)('%s: every pair that is drawn', (_name, c) => {
  expect(failing(c, WORDS, 4.5)).toEqual([]);
  expect(failing(c, SIGNS, 3)).toEqual([]);
});

it('S-12 and S-16: words over the blur of a white photo', () => {
  const white = [255, 255, 255];
  const at = (y: number) => {
    const i = SHADE.findIndex(([to]) => to >= y);
    const [a, b] = [SHADE[Math.max(0, i - 1)]!, SHADE[i]!];
    const part = a[0] === b[0] ? b[1] : a[1] + ((y - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    return over([0, 0, 0], part, white); // the shade is black
  };
  // "Casting to" at the top, the name from the middle, the times and tools below.
  expect(contrast(rgb(DARK.ink), at(0))).toBeGreaterThan(4.5);
  expect(contrast(rgb(DARK.ink2), at(0.55))).toBeGreaterThan(4.5);
  expect(contrast(rgb(DARK.accent), at(0.6))).toBeGreaterThan(4.5);
  expect(contrast(rgb(DARK.error), at(0.9))).toBeGreaterThan(4.5);
});

it('no text under 12', () => expect(Object.values(TYPE).filter((s) => s.fontSize < 12)).toEqual([]));

it('the fonts: files are in the app, and iPhone finds them by the name inside the file', () => {
  const root = join(__dirname, '../../..');
  const app = readFileSync(join(root, 'app.json'), 'utf8');
  for (const { file, postScript } of Object.values(FONT_FILES)) {
    expect(app).toContain(`./assets/fonts/${file}.ttf`);
    expect(readFileSync(join(root, 'assets/fonts', `${file}.ttf`)).includes(Buffer.from(postScript, 'utf16le').swap16())).toBe(true);
  }
  expect(readdirSync(join(root, 'assets/fonts')).filter((f) => f.endsWith('.ttf'))).toHaveLength(Object.keys(FONT_FILES).length);
});
