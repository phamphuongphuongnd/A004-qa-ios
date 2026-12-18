/**
 * Tails of g, j, p, q, y were cut at 200 % text (S-12, "Morning Light"). Android 14 and later scale big sizes less than
 * small ones, so a line shrinks against its letters (measured on an emulator, 17/12). Below 125 % a line of the font's own
 * height (ascent + descent, read from the file) and a tenth more has room enough; above, Txt sets no line at all.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { FONT_FILES, TYPE } from '../tokens';
import { OWN_LINE_SCALE } from '../Txt';

const root = join(__dirname, '../../..');

/** (ascent − descent) / unitsPerEm from the `hhea` table of a TrueType file. */
function naturalHeight(file: string): number {
  const b = readFileSync(join(root, 'assets/fonts', `${file}.ttf`));
  const tables = new Map<string, number>();
  for (let i = 0; i < b.readUInt16BE(4); i++) tables.set(b.toString('latin1', 12 + i * 16, 16 + i * 16), b.readUInt32BE(20 + i * 16));
  const upm = b.readUInt16BE(tables.get('head')! + 18);
  return (b.readInt16BE(tables.get('hhea')! + 4) - b.readInt16BE(tables.get('hhea')! + 6)) / upm;
}

const natural = Math.max(...Object.values(FONT_FILES).map((f) => naturalHeight(f.file)));
const FLOOR = natural + 0.1;

/** Android's FontScaleConverterFactory: size in sp → dp, straight lines between the points and between the scales. */
const SP = [8, 10, 12, 14, 18, 20, 24, 30, 100];
const DP: Record<number, number[]> = {
  1: SP,
  1.15: [9.2, 11.5, 13.8, 16.4, 19.8, 21.8, 25.2, 30, 100],
  1.3: [10.4, 13, 15.6, 18.8, 21.6, 23.6, 26.4, 30, 100],
  2: [16, 20, 24, 26, 30, 34, 36, 38, 100],
};
function android(sp: number, scale: number): number {
  const at = (s: number) => {
    const i = Math.max(1, SP.findIndex((x) => x >= sp));
    const part = (sp - SP[i - 1]!) / (SP[i]! - SP[i - 1]!);
    return DP[s]![i - 1]! + part * (DP[s]![i]! - DP[s]![i - 1]!);
  };
  const known = Object.keys(DP).map(Number).sort((a, b) => a - b);
  const hi = known.find((k) => k >= scale)!;
  const lo = known.filter((k) => k <= scale).at(-1)!;
  return hi === lo ? at(hi) : at(lo) + ((scale - lo) / (hi - lo)) * (at(hi) - at(lo));
}

it('the font is as high as we think', () => expect(natural).toBeCloseTo(1.2, 2));

describe('every kind of text', () => {
  it.each(Object.entries(TYPE))('%s: the line is at least the font plus a tenth', (_kind, t) => expect(t.lineHeight / t.fontSize).toBeGreaterThanOrEqual(FLOOR - 1e-9));

  it.each([1, 1.15, 1.2, 1.24])('at text scale %s on Android 14 and later the line is still as high as the font', (scale) => {
    for (const [kind, t] of Object.entries(TYPE)) expect([kind, android(t.lineHeight, scale) / android(t.fontSize, scale) >= natural - 0.005]).toEqual([kind, true]);
  });

  it('at 200 % it would not be: that is why Txt leaves the line to the font from OWN_LINE_SCALE on', () => {
    expect(android(TYPE.titleLg.lineHeight, 2) / Math.min(android(22, 2), 22 * 1.6)).toBeLessThan(1.1);
    expect(OWN_LINE_SCALE).toBe(1.25);
  });
});

describe('lines written by hand', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '__tests__' || e.name === 'node_modules' || e.name === 'tokens.ts') continue;
      if (e.isDirectory()) walk(join(dir, e.name));
      else if (/\.tsx?$/.test(e.name)) files.push(join(dir, e.name));
    }
  };
  walk(join(root, 'src'));
  walk(join(root, 'app'));
  it('a fontSize with a lineHeight beside it keeps the floor', () => {
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/fontSize:\s*(\d+(?:\.\d+)?)[^{}\n]*?lineHeight:\s*(\d+(?:\.\d+)?)\b(?!\s*\*)/g)) {
        if (Number(m[2]) / Number(m[1]) < FLOOR - 1e-9) bad.push(`${f.replace(root, '')}: fontSize ${m[1]}, lineHeight ${m[2]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
