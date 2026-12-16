import { parse } from 'acorn';

import en from '@/i18n/en/casting.json';

import { LOST_MS } from '../../lost';
import { busyPage, tvPage } from '../page';

const PAGE = tvPage(en.tvPage);
const BUSY_PAGE = busyPage(en.tvPage);

const script = /<script>([\s\S]*)<\/script>/.exec(PAGE)?.[1] ?? '';

describe('the page for old TV browsers', () => {
  it('is ES5', () => {
    expect(script.length).toBeGreaterThan(1000);
    expect(() => parse(script, { ecmaVersion: 5 })).not.toThrow();
  });

  it('keeps the picture as long as the phone says "Reconnecting…": it notices up to 12 s late', () => {
    expect(Number(/GIVE_UP_MS = (\d+);/.exec(script)?.[1])).toBeGreaterThanOrEqual(LOST_MS + 12_000);
  });

  it('does not use what Chromium 38 and WebKit 538 do not have', () => {
    expect(script).not.toMatch(/\b(fetch|Promise|Object\.assign|Array\.from|URLSearchParams|IntersectionObserver)\s*[.(]/);
    expect(script).not.toMatch(/\.(includes|startsWith|endsWith|padStart|remove|append|closest|finally)\(/);
    expect(PAGE).not.toMatch(/display:\s*(flex|grid)|object-fit|var\(--|[^-]gap:|inset:/);
  });

  it.each([['page', PAGE], ['busy page', BUSY_PAGE]])('%s: nothing comes from outside', (_name, html) => {
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/@import|url\(|<link|<script src/);
  });

  it('never writes text as HTML', () => {
    expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function/);
  });

  it('a translation with < & " in it stays text', () => {
    const odd = '<script>x</script> & "y"';
    const html = tvPage({ ready: odd, start: odd, pressOk: odd, ended: odd, busy: odd, busyNote: odd });
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;');
  });

  it('says what the mockups say', () => {
    for (const line of [
      'Ready. Pick something on your phone.', '>Start</button>', 'Press OK on your remote once so this screen can play sound.',
      'Casting ended. You can close this page.', 'Another screen is already connected.', 'Stop casting on the phone, then open the link again.',
    ]) expect(PAGE).toContain(line);
    expect(BUSY_PAGE).toContain('Another screen is already connected.');
  });
});
