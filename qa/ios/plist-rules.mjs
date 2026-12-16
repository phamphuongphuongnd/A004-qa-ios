/** What Info.plist must and must not say (product.md §6, §3.12). Pure: checked on the built app and, on any PC, on `expo config`. */
import { readFileSync } from 'node:fs';
import path from 'node:path';


/** The exact values written by the app's own config, so that this file cannot drift from it. */
export function expected(root = '.') {
  const app = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
  const plugin = (name) => app.plugins.find((p) => Array.isArray(p) && p[0] === name)?.[1] ?? {};
  // Its exports, without loading expo/config-plugins (node_modules is not there when the app comes from the cache).
  const network = readFileSync(path.join(root, 'plugins/withIosNetwork.js'), 'utf8');
  const text = (re) => re.exec(network)?.[1];
  return {
    name: app.name,
    bundleId: app.ios.bundleIdentifier,
    version: app.version,
    build: app.ios.buildNumber,
    scheme: app.scheme,
    services: [...(text(/SERVICES = \[([^\]]+)\]/) ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]),
    strings: {
      NSLocalNetworkUsageDescription: text(/WHY = '([^']+)'/),
      NSPhotoLibraryUsageDescription: plugin('expo-media-library').photosPermission,
      NSAppleMusicUsageDescription: app.ios.infoPlist.NSAppleMusicUsageDescription,
    },
    shareRules: plugin('expo-share-intent').iosActivationRules ?? {},
    privacyApis: app.ios.privacyManifests.NSPrivacyAccessedAPITypes.map((t) => t.NSPrivacyAccessedAPIType),
  };
}

/** [good, text, detail][] */
export function plistChecks(p, want) {
  const out = [];
  const is = (good, text, detail = '') => out.push([!!good, text, detail]);
  for (const [key, value] of Object.entries(want.strings)) is(value && p[key] === value, `${key} is the text of app.json`, `found ${JSON.stringify(p[key])}`);
  const extra = Object.keys(p).filter((k) => /UsageDescription$/.test(k) && !(k in want.strings));
  is(!extra.length, 'no other permission text (camera, microphone, location, contacts, tracking…)', extra.join(', '));

  const services = p.NSBonjourServices ?? [];
  is(want.services.length > 0 && JSON.stringify(services) === JSON.stringify(want.services), `NSBonjourServices = ${want.services.join(', ')}`, `found ${JSON.stringify(services)}`);
  is(services.includes('_googlecast._tcp') && services.some((s) => /^_[0-9A-F]{8}\._googlecast\._tcp$/.test(s)), 'Google Cast: general service and the receiver app id');

  const ats = p.NSAppTransportSecurity ?? {};
  is(ats.NSAllowsLocalNetworking === true, 'plain HTTP allowed on the local network');
  is(ats.NSAllowsArbitraryLoads !== true && !ats.NSExceptionDomains, 'no plain HTTP anywhere else', JSON.stringify(ats));
  is((p.UIBackgroundModes ?? []).join() === 'audio', 'UIBackgroundModes = audio only', JSON.stringify(p.UIBackgroundModes));
  is(p.ITSAppUsesNonExemptEncryption === false, 'ITSAppUsesNonExemptEncryption = false');
  is((p.CFBundleURLTypes ?? []).some((t) => t.CFBundleURLSchemes?.includes(want.scheme)), `URL scheme ${want.scheme}`);
  is(p.CFBundleShortVersionString === want.version && String(p.CFBundleVersion) === want.build, `version ${want.version} (${want.build})`, `${p.CFBundleShortVersionString} (${p.CFBundleVersion})`);
  return out;
}

/** The privacy manifest of the app: [good, text, detail][]. */
export function privacyChecks(p, want) {
  const have = (p.NSPrivacyAccessedAPITypes ?? []).map((t) => t.NSPrivacyAccessedAPIType);
  const missing = want.privacyApis.filter((x) => !have.includes(x));
  return [
    [p.NSPrivacyTracking === false && !(p.NSPrivacyCollectedDataTypes ?? []).length, 'privacy manifest: no tracking, nothing collected', ''],
    [!missing.length, 'privacy manifest: every API of app.json', missing.join(', ')],
  ];
}

/** The share extension's Info.plist. `built`: the ids are filled in only in the built one. */
export function shareChecks(p, want, built) {
  const rules = p.NSExtension?.NSExtensionAttributes?.NSExtensionActivationRule ?? {};
  // Xcode writes the keys of a built plist in its own order.
  const sorted = (o) => JSON.stringify(Object.entries(o).sort());
  const out = [
    [p.NSExtension?.NSExtensionPointIdentifier === 'com.apple.share-services', 'share extension: in the share sheet', ''],
    [p.CFBundleDisplayName === want.name, `share extension: people see "${want.name}"`, `found ${JSON.stringify(p.CFBundleDisplayName)}`],
    [p.AppGroupIdentifier === `group.${want.bundleId}`, 'share extension: the app group of the app', `found ${p.AppGroupIdentifier}`],
    [Object.keys(want.shareRules).length > 0 && sorted(rules) === sorted(want.shareRules), 'share extension: photos, videos and files as in app.json', JSON.stringify(rules)],
  ];
  if (built) {
    out.push([p.CFBundleIdentifier === `${want.bundleId}.share-extension`, `share extension: id ${want.bundleId}.share-extension`, `found ${p.CFBundleIdentifier}`]);
    out.push([p.CFBundleShortVersionString === want.version && String(p.CFBundleVersion) === want.build, `share extension: version ${want.version} (${want.build}), as the app`, `${p.CFBundleShortVersionString} (${p.CFBundleVersion})`]);
  }
  return out;
}

/** project.pbxproj (from prebuild or rewritten by CocoaPods): is the extension a target, and is it put into the app? */
export function shareTargetChecks(pbxproj) {
  return [
    [/productType = "?com\.apple\.product-type\.app-extension"?;/.test(pbxproj), 'project: the share extension is a target', 'no app-extension target'],
    [/isa = PBXTargetDependency;/.test(pbxproj), 'project: the app builds it', 'no target dependency'],
    [/\.appex in /.test(pbxproj) && /dstSubfolderSpec = 13;/.test(pbxproj), 'project: it is copied into PlugIns', 'no copy step for the .appex'],
  ];
}
