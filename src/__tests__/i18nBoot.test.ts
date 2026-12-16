import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * B-01: with Metro `inlineRequires` a named import (`import { t } from '@/i18n'`) only runs the module on the first t()
 * call, so the first screen of a fresh install rendered raw keys ("s01.skip"). A bare side-effect import is never
 * inlined; both entry points must keep one, before anything else renders.
 */
const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('i18n boots before the first screen (B-01)', () => {
  it('metro still inlines requires (why the bare imports are needed)', () => {
    expect(read('metro.config.js')).toMatch(/inlineRequires:\s*true/);
  });

  it('index.ts imports ./src/i18n as a bare side-effect import before the router entry', () => {
    const src = read('index.ts');
    const i18n = src.search(/^import '\.\/src\/i18n';/m);
    const router = src.search(/^import 'expo-router\/entry';/m);
    expect(i18n).toBeGreaterThanOrEqual(0);
    expect(router).toBeGreaterThan(i18n);
  });

  it("app/_layout.tsx starts with a bare import '@/i18n' before any other import", () => {
    const lines = read('app/_layout.tsx')
      .split('\n')
      .filter((l) => /^import /.test(l));
    expect(lines[0].trim()).toBe("import '@/i18n';");
  });
});
