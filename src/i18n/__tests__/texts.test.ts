import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import { t } from '..';
import { resources } from '../resources';

import { NEW_TEXTS, SHORTENED_IN_PRODUCT, SPOKEN_ONLY } from '../testing/newTexts';

/**
 * Keeps unapproved words out of the app: every text is in product.md, or listed in newTexts.ts (which only grows with the
 * coordinator's yes). A `{{value}}` stands for any sample product.md shows: "Living Room TV", "12". Mockups do not count:
 * product.md wins over them for words.
 */
const root = join(__dirname, '..', '..', '..');
const PRODUCT = join(root, 'product.md');

type Tree = { [key: string]: string | Tree };
function* leaves(node: Tree, path: string): Generator<[key: string, text: string]> {
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'string') yield [`${path}${k}`, v];
    else yield* leaves(v, `${path}${k}.`);
  }
}
const texts = Object.entries(resources.en).flatMap(([ns, tree]) => [...leaves(tree as Tree, `${ns}:`)]);

/** product.md writes straight quotes, the app curly ones. */
const plain = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const pattern = (text: string) =>
  plain(text)
    .split(/\{\{[^}]+\}\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^"]{1,80}?');

/** A full sentence may stand alone, without the ones around it. */
const sentence = (text: string) => (/^[A-Z].{20,}[.?!]$/.test(text) ? `(?:[^"]*[.?!] )?${pattern(text)}(?: [^"]*)?` : pattern(text));

function productHas(doc: string) {
  return (text: string) => {
    if (new RegExp(`"${sentence(text)}"`).test(doc)) return true;
    // Choices are listed without quotes: "Photo quality" (Standard / High).
    return /^[\w.&+ -]{2,20}$/.test(text) && new RegExp(`[(/,] ?${pattern(text)} ?[/,)]`).test(doc);
  };
}

/** A count that reads the same for one and many, or never is one. */
const NO_PLURAL = ['common:selection.count', 'library:s05.more', 'player:s12.audioTracks'];

describe('texts of the app', () => {
  it('uses one kind of apostrophe, quotes and dots', () => {
    const bad = texts.filter(([, s]) => /['"]|\.\.\.|\s{2}|^\s|\s$/.test(s.replace(/\{\{[^}]+\}\}/g, 'x')));
    expect(bad).toEqual([]);
  });

  it('has both plural forms, with {{count, number}} (2,316 photos)', () => {
    const keys = new Set(texts.map(([key]) => key));
    const bad = texts.flatMap(([key, s]) => {
      const m = /^(.*)_(one|other)$/.exec(key);
      if (!m) return s.includes('{{count') && !NO_PLURAL.includes(key) ? [key] : [];
      return keys.has(`${m[1]}_${m[2] === 'one' ? 'other' : 'one'}`) && s.includes('{{count, number}}') ? [] : [key];
    });
    expect(bad).toEqual([]);
  });

  it('fills in counts the way a person reads them', () => {
    expect(t('common:counts.photo', { count: 1 })).toBe('1 photo');
    expect(t('common:counts.photo', { count: 2316 })).toBe('2,316 photos');
    expect(t('player:s12.photoOf', { n: 3, total: 1024 })).toBe('3 of 1,024');
  });

  it('never lists months or weekdays: the system formats dates', () => {
    const names = /^(January|February|March|April|May|June|July|August|September|October|November|December|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)\b/;
    expect(texts.filter(([, s]) => names.test(s))).toEqual([]);
  });

  // The public iOS build check does not get product.md.
  const withProduct = existsSync(PRODUCT) ? describe : describe.skip;
  withProduct('against product.md', () => {
    const listed = [...NEW_TEXTS, ...SHORTENED_IN_PRODUCT, ...SPOKEN_ONLY];
    let inProduct: (text: string) => boolean;
    beforeAll(() => {
      inProduct = productHas(plain(readFileSync(PRODUCT, 'utf8').replace(/\*\*/g, '')));
    });

    it('every text is in product.md or listed in newTexts.ts', () => {
      const known = new Set(listed);
      const byKey = new Map(texts);
      // "1 song" needs no approval when product.md shows "12 songs".
      const twin = (key: string) => byKey.get(key.replace(/_(one|other)$/, (_, form) => (form === 'one' ? '_other' : '_one')));
      const unknown = texts.filter(([key, s]) => !known.has(s) && !inProduct(s) && !inProduct(twin(key) ?? s));
      expect(unknown.map(([key, s]) => `${key}: ${s}`)).toEqual([]);
    });

    it('newTexts.ts holds only texts that are used and still missing from product.md', () => {
      const used = new Set(texts.map(([, s]) => s));
      expect(listed.filter((s) => !used.has(s) || inProduct(s))).toEqual([]);
      expect(new Set(listed).size).toBe(listed.length);
    });

    it('notices a word that nobody approved', () => {
      expect(inProduct('Works with every TV in the world')).toBe(false);
      expect(inProduct('Casting to {{tv}}')).toBe(true);
    });
  });
});
