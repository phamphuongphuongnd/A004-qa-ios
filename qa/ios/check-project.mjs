/**
 * The generated iOS project, before it is built: node qa/ios/check-project.mjs <meta dir>
 * <meta dir> (filled by the workflow, cached with the app): Podfile.lock, AppDelegate.swift, *.entitlements,
 * ExpoModulesProvider.swift, Info.plist, PrivacyInfo.xcprivacy, project.pbxproj, ShareExtension-Info.plist.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { execFileSync } from 'node:child_process';

import { iosModules, report } from './lib.mjs';
import { expected, plistChecks, privacyChecks, shareChecks, shareTargetChecks } from './plist-rules.mjs';

const meta = process.argv[2] ?? 'build/meta';
const read = (name) => (existsSync(path.join(meta, name)) ? readFileSync(path.join(meta, name), 'utf8') : null);
const r = report('Project: pods, Cast setup, entitlements');

const modules = iosModules();
const lock = read('Podfile.lock');
if (!lock) r.fail('Podfile.lock not found: pod install did not finish');
const podIn = (pod) => new RegExp(`^  - "?${pod.replace(/[.+]/g, '\\$&')}"?[ /(:]`, 'm').test(lock ?? '');

for (const m of modules) {
  if (!m.onIos) {
    if (m.hasSwift) r.fail(`modules/${m.name} has an ios folder, but expo-module.config.json does not list "apple"`);
    else r.say(`modules/${m.name}: Android only`);
    continue;
  }
  if (!m.pod) r.fail(`modules/${m.name} lists "apple", but has no podspec with a name`);
  else if (lock) r.expect(podIn(m.pod), `modules/${m.name}: pod ${m.pod} in Podfile.lock`, 'not linked');
}
if (lock) for (const pod of ['google-cast-sdk', 'react-native-google-cast']) r.expect(podIn(pod), `pod ${pod} in Podfile.lock`, 'not linked');

const provider = read('ExpoModulesProvider.swift');
if (!provider) r.warn('ExpoModulesProvider.swift not found: which modules JS can load is checked in the built app only');
else for (const m of modules) for (const c of m.classes) r.expect(provider.includes(`${c}.self`), `${c} is registered with Expo`, 'missing in ExpoModulesProvider.swift');

const delegate = read('AppDelegate.swift');
if (!delegate) r.fail('AppDelegate.swift not found');
else {
  const at = (text) => delegate.indexOf(text);
  const start = at('GCKCastContext.setSharedInstanceWith(options)');
  r.expect(start >= 0, 'AppDelegate starts Google Cast');
  for (const l of ['options.physicalVolumeButtonsWillControlDeviceVolume = true', 'options.disableAnalyticsLogging = true']) {
    r.expect(at(l) >= 0 && at(l) < start, `AppDelegate: ${l}, before Cast starts`);
  }
}

// Plists and the project as prebuild and pod install left them: what is wrong here would otherwise show only after the build.
const plist = (name) => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', path.join(meta, name)], { encoding: 'utf8' }));
const all = (checks, prefix = '') => checks.forEach(([good, line, detail]) => r.expect(good, `${prefix}${line}`, detail));
const want = expected();
if (!read('Info.plist')) r.warn('Info.plist of the project not found');
else all(plistChecks(plist('Info.plist'), want), 'Info.plist: ');
if (!read('PrivacyInfo.xcprivacy')) r.fail('PrivacyInfo.xcprivacy of the project not found');
else all(privacyChecks(plist('PrivacyInfo.xcprivacy'), want));
all(shareTargetChecks(read('project.pbxproj') ?? ''));
if (!read('ShareExtension-Info.plist')) r.fail('ShareExtension-Info.plist not found in its own folder');
else all(shareChecks(plist('ShareExtension-Info.plist'), want, false));

const multicast = process.env.TVBEAM_IOS_MULTICAST === '1';
const files = existsSync(meta) ? readdirSync(meta).filter((f) => f.endsWith('.entitlements')) : [];
if (!files.length) r.warn('no .entitlements file');
for (const f of files) {
  const text = read(f);
  r.say(`${f}: ${[...text.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]).join(', ') || 'empty'}`);
  if (!multicast) r.expect(!text.includes('networking.multicast'), `${f}: no multicast entitlement (TVBEAM_IOS_MULTICAST is off)`);
}
if (r.failed) process.exitCode = 1;
