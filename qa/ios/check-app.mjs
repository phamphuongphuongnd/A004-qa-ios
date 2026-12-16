/** The built .app (also when it comes from the cache): node qa/ios/check-app.mjs build/app/TVBeam.app */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { iosModules, report } from './lib.mjs';
import { expected, plistChecks } from './plist-rules.mjs';

const app = process.argv[2];
const r = report('Built app');
const plist = (file) => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8', maxBuffer: 1 << 24 }));

if (!app || !existsSync(path.join(app, 'Info.plist'))) r.fail(`no app at "${app}"`);
else {
  const want = expected();
  const info = plist(path.join(app, 'Info.plist'));
  r.say(`${info.CFBundleIdentifier} · iOS ${info.MinimumOSVersion}+ · SDK ${info.DTSDKName}`);
  r.expect(info.CFBundleIdentifier === want.bundleId, `bundle id ${want.bundleId}`, info.CFBundleIdentifier);
  for (const [good, text, detail] of plistChecks(info, want)) r.expect(good, text, detail);

  const privacy = path.join(app, 'PrivacyInfo.xcprivacy');
  if (!existsSync(privacy)) r.fail('no PrivacyInfo.xcprivacy');
  else {
    const p = plist(privacy);
    const have = (p.NSPrivacyAccessedAPITypes ?? []).map((t) => t.NSPrivacyAccessedAPIType);
    const missing = want.privacyApis.filter((x) => !have.includes(x));
    r.expect(p.NSPrivacyTracking === false && !(p.NSPrivacyCollectedDataTypes ?? []).length, 'privacy manifest: no tracking, nothing collected');
    r.expect(!missing.length, 'privacy manifest: every API of app.json', missing.join(', '));
  }

  // Read by the app to hide DLNA on iPhone (docs/adr/0002).
  const embedded = readdirSync(app, { recursive: true }).map(String).find((f) => f.endsWith(`EXConstants.bundle${path.sep}app.config`));
  if (!embedded) r.warn('embedded app.config not found');
  else {
    const on = JSON.parse(readFileSync(path.join(app, embedded), 'utf8')).extra?.iosMulticast === true;
    r.expect(on === (process.env.TVBEAM_IOS_MULTICAST === '1'), `the app knows that multicast is ${process.env.TVBEAM_IOS_MULTICAST === '1' ? 'on' : 'off'}`);
  }

  const exe = readFileSync(path.join(app, info.CFBundleExecutable)).toString('latin1');
  // Swift may rename a class in the binary (mangling), so a miss is a hint, not a failure: the smoke launch reads the app log
  // for "Cannot find native module".
  for (const m of iosModules().filter((x) => x.onIos)) for (const c of m.classes) (exe.includes(c) ? r.ok(`${c} is in the program`) : r.warn(`${c} not found in the program text (modules/${m.name})`));

  const plugins = path.join(app, 'PlugIns');
  const ext = existsSync(plugins) ? readdirSync(plugins).filter((f) => f.endsWith('.appex')) : [];
  r.expect(ext.length === 1, '"Share to TVBeam" extension inside the app', ext.join(', ') || 'none');
}
if (r.failed) process.exitCode = 1;
