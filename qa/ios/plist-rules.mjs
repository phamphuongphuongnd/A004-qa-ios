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
