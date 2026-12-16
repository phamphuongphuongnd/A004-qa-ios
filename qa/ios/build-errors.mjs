/**
 * Every compile and link error of an xcodebuild log, once each, as file:line:column: text.
 *   node qa/ios/build-errors.mjs build/xcodebuild.log <xcodebuild exit code>
 * Writes out/build-errors.txt (all) and adds them to out/summary.txt. Warnings of the app's own Swift are listed too:
 * most are concurrency remarks that become errors with Swift 6.
 */
import { createReadStream, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { OUT, report } from './lib.mjs';

const [log = 'build/xcodebuild.log', code = '0'] = process.argv.slice(2);
const cwd = (process.env.GITHUB_WORKSPACE ?? process.cwd()).replace(/\\/g, '/').replace(/\/$/, '');
const short = (file) => file.replace(`${cwd}/`, '').replace(/^.*\/(node_modules\/)/, '$1').replace(/^.*\/(modules\/)/, '$1');

const errors = new Map();
const warnings = new Map();
const failedCommands = [];
let undefinedSymbols = null;
let inFailed = false;
/** The next line shows the code, the one after it the caret. */
let codeFor = null;

for await (const raw of createInterface({ input: createReadStream(log), crlfDelay: Infinity })) {
  const line = raw.trimEnd();
  if (codeFor) {
    if (line.trim() && !/^\/|error:|warning:/.test(line)) codeFor.code = line.trim().slice(0, 160);
    codeFor = null;
  }
  const at = /^(\/[^:]+|[A-Za-z0-9_./ -]+\.(?:swift|m|mm|h|c|cpp)):(\d+):(\d+): (?:fatal )?(error|warning): (.*)$/.exec(line);
  if (at) {
    const [, file, row, column, kind, text] = at;
    const where = short(file);
    const list = kind === 'error' ? errors : warnings;
    if (kind === 'warning' && !where.startsWith('modules/')) continue;
    const key = `${where}:${row}:${column}: ${text}`;
    if (!list.has(key)) list.set(key, { where, code: '' });
    codeFor = list.get(key);
    continue;
  }
  if (/^Undefined symbols? for architecture/.test(line)) {
    undefinedSymbols = [];
    continue;
  }
  if (undefinedSymbols && /^\s+"/.test(line)) {
    errors.set(`link: undefined symbol ${line.trim().replace(/, referenced from:$/, '')}`, { where: 'link', code: '' });
    continue;
  }
  if (/^ld: /.test(line) && !/warning/.test(line)) errors.set(`link: ${line}`, { where: 'link', code: '' });
  // Errors without a place: a missing framework, a script phase, a target setting.
  else if (/^(?:\s*)error: /.test(line)) errors.set(`build: ${line.trim()}`, { where: 'build', code: '' });
  if (/^The following build commands failed:/.test(line)) {
    inFailed = true;
    continue;
  }
  if (inFailed) {
    if (/^\(\d+ failures?\)/.test(line)) inFailed = false;
    else if (line.trim() && failedCommands.length < 200) failedCommands.push(short(line.trim()));
  }
}

const r = report('Build');
const ok = code === '0';
const groupOf = (where) => /^(?:node_modules\/(?:@[^/]+\/)?[^/]+|modules\/[^/]+|ios\/Pods\/[^/]+)/.exec(where)?.[0] ?? (where === 'link' || where === 'build' ? where : path.posix.dirname(where));
const show = (list, limit) => {
  const groups = new Map();
  for (const [text, e] of list) groups.set(groupOf(e.where), [...(groups.get(groupOf(e.where)) ?? []), [text, e.code]]);
  let left = limit;
  for (const [name, items] of [...groups].sort((a, b) => Number(b[0].startsWith('modules/')) - Number(a[0].startsWith('modules/')))) {
    r.say(`${name} (${items.length})`);
    for (const [text, src] of items) {
      if (left-- <= 0) return r.say('… the rest is in build-errors.txt');
      r.say(`  ${text}${src ? `\n          ${src}` : ''}`);
    }
  }
};
if (ok) r.ok('xcodebuild succeeded');
else r.fail(`xcodebuild failed (exit ${code}): ${errors.size} different errors`);
if (errors.size) show(errors, 300);
if (!ok && failedCommands.length) {
  r.say(`commands that failed (${failedCommands.length})`);
  for (const c of failedCommands.slice(0, 40)) r.say(`  ${c.slice(0, 220)}`);
}
if (!ok && !errors.size) r.say('no error line recognised: read xcodebuild-tail.txt');
if (warnings.size) {
  r.say(`warnings in our own Swift: ${warnings.size}`);
  show(warnings, 60);
}
const all = (list) => [...list].map(([text, e]) => `${text}${e.code ? `\n    ${e.code}` : ''}`).join('\n');
writeFileSync(path.join(OUT, 'build-errors.txt'), `ERRORS (${errors.size})\n${all(errors)}\n\nFAILED COMMANDS\n${failedCommands.join('\n')}\n\nWARNINGS in modules/ (${warnings.size})\n${all(warnings)}\n`);
