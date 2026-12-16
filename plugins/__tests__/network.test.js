const appConfig = require('../../app.config.js');
const { addAudio } = require('../withAudioShare');
const { setNetworkPlist } = require('../withIosNetwork');
const { TARGET } = require('../withIosShareName');
const { getShareExtensionName } = require('expo-share-intent/plugin/build/ios/constants');
const { releaseManifest } = require('../withReleaseOnlyPermissions');
const { expo } = require('../../app.json');

const evaluate = () => appConfig({ config: JSON.parse(JSON.stringify(expo)) });

describe('network configuration', () => {
  it('targets SDK 36 and never declares ACCESS_LOCAL_NETWORK (declaring it loses the automatic grant)', () => {
    const build = expo.plugins.find((p) => p[0] === 'expo-build-properties')[1];
    expect(build.android.targetSdkVersion).toBe(36);
    expect(build.android.usesCleartextTraffic).toBe(true);
    expect(expo.android.permissions).not.toContain('android.permission.ACCESS_LOCAL_NETWORK');
    expect(expo.android.blockedPermissions).toContain('android.permission.ACCESS_LOCAL_NETWORK');
  });

  it('keeps INTERNET in release: TVs read files from the phone', () => {
    expect(releaseManifest()).not.toContain('android.permission.INTERNET');
    expect(releaseManifest()).toContain('SYSTEM_ALERT_WINDOW');
  });

  it('asks for the iPhone multicast entitlement only when the switch is on', () => {
    delete process.env.TVBEAM_IOS_MULTICAST;
    expect(evaluate().extra.iosMulticast).toBe(false);
    expect(evaluate().ios.entitlements).toBeUndefined();
    process.env.TVBEAM_IOS_MULTICAST = '1';
    expect(evaluate().extra.iosMulticast).toBe(true);
    expect(evaluate().ios.entitlements).toEqual({ 'com.apple.developer.networking.multicast': true });
    delete process.env.TVBEAM_IOS_MULTICAST;
  });

  it('lists the Bonjour services Cast, Android TV, Samsung and Fire TV need, local HTTP only', () => {
    const plist = setNetworkPlist({ NSBonjourServices: ['_expo._tcp'] });
    expect(plist.NSBonjourServices).toEqual(expect.arrayContaining(['_googlecast._tcp', '_CC1AD845._googlecast._tcp', '_androidtvremote2._tcp', '_samsungmsf._tcp', '_amzn-wplay._tcp']));
    expect(plist.NSAppTransportSecurity).toEqual({ NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true });
  });

  it('runs the audio filter after expo-share-intent wrote its own (mods run in reverse plugin order)', () => {
    const names = expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
    expect(names.indexOf('./plugins/withAudioShare')).toBeLessThan(names.indexOf('expo-share-intent'));
  });

  it('keeps the iPhone share extension a target of its own: its name is not the app name, only the shown name is', () => {
    const names = expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
    const share = expo.plugins.find((p) => p[0] === 'expo-share-intent')[1];
    const target = getShareExtensionName(share);
    expect(target).toBe(TARGET);
    expect(target.toLowerCase()).not.toBe(expo.name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase());
    expect(names.indexOf('./plugins/withIosShareName')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('./plugins/withIosShareName')).toBeLessThan(names.indexOf('expo-share-intent'));
  });

  it('adds audio to the share filters only', () => {
    const data = (t) => ({ $: { 'android:mimeType': t } });
    const filter = (action, d) => ({ action: [{ $: { 'android:name': action } }], data: d });
    const main = {
      $: { 'android:name': '.MainActivity' },
      'intent-filter': [filter('android.intent.action.SEND', [data('image/*')]), filter('android.intent.action.VIEW', [{ $: { 'android:scheme': 'tvbeam' } }])],
    };
    addAudio({ manifest: { application: [{ activity: [main] }] } });
    expect(main['intent-filter'][0].data).toHaveLength(2);
    expect(main['intent-filter'][1].data).toHaveLength(1);
  });
});
