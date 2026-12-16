/** Shared by the qa/ios checks. Every check appends to out/summary.txt; a line starting with FAIL makes the run red at the end. */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const OUT = process.env.QA_OUT ?? 'out';

export function report(title) {
  mkdirSync(OUT, { recursive: true });
  let failed = 0;
  const line = (text) => {
    console.log(text);
    appendFileSync(path.join(OUT, 'summary.txt'), `${text}\n`);
  };
  line(`\n== ${title}`);
  return {
    say: (text) => line(`   ${text}`),
    ok: (text) => line(`ok   ${text}`),
    warn: (text) => line(`WARN ${text}`),
    fail: (text) => {
      failed++;
      line(`FAIL ${text}`);
      if (process.env.GITHUB_ACTIONS) console.log(`::error::${text}`);
    },
    /** ok or FAIL. */
    expect(good, text, detail = '') {
      if (good) this.ok(text);
      else this.fail(detail ? `${text}: ${detail}` : text);
    },
    get failed() {
      return failed;
    },
  };
}

/** The app's own native modules on iPhone, read from modules/* (never a hand-written list). */
export function iosModules(root = '.') {
  const dir = path.join(root, 'modules');
  return readdirSync(dir)
    .filter((name) => existsSync(path.join(dir, name, 'expo-module.config.json')))
    .map((name) => {
      const config = JSON.parse(readFileSync(path.join(dir, name, 'expo-module.config.json'), 'utf8'));
      const ios = path.join(dir, name, 'ios');
      const podspec = existsSync(ios) ? readdirSync(ios).find((f) => f.endsWith('.podspec')) : undefined;
      const spec = podspec ? readFileSync(path.join(ios, podspec), 'utf8') : '';
      return {
        name,
        onIos: (config.platforms ?? []).some((p) => p === 'apple' || p === 'ios'),
        hasSwift: existsSync(ios),
        pod: /s\.name\s*=\s*['"]([^'"]+)['"]/.exec(spec)?.[1] ?? null,
        classes: (config.apple ?? config.ios)?.modules ?? [],
      };
    });
}
