/* Cast SDK settings: checked on what react-native-google-cast's own plugin writes, so an update of it that moves things fails here. */
const fs = require('fs');
const path = require('path');
const {
  addSwiftGoogleCastAppDelegateDidFinishLaunchingWithOptions: castSetup,
} = require('react-native-google-cast/lib/commonjs/plugin/withIosGoogleCast');
const { addIosOptions, setOptionsProvider, KEY, PROVIDER } = require('../withCastOptions');
const { expo } = require('../../app.json');

const names = expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
const cast = expo.plugins.find((p) => p[0] === 'react-native-google-cast')[1];
const APP_DELEGATE = `import React

class AppDelegate: ExpoAppDelegate {
  public override func application(_ application: UIApplication) -> Bool {
    let delegate = ReactNativeDelegate()
  }
}
`;
const row = (name, value) => ({ $: { 'android:name': name, 'android:value': value } });

describe('withCastOptions', () => {
  it('stands before react-native-google-cast (mods run in reverse plugin order)', () => {
    expect(names.indexOf('./plugins/withCastOptions')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('./plugins/withCastOptions')).toBeLessThan(names.indexOf('react-native-google-cast'));
  });

  it('Android: the manifest names our provider, and that class is in the module', () => {
    const rows = [row('other', 'x'), row(KEY, 'com.reactnative.googlecast.GoogleCastOptionsProvider')];
    setOptionsProvider({ manifest: { application: [{ 'meta-data': rows }] } });
    expect(rows.map((r) => r.$['android:value'])).toEqual(['x', PROVIDER]);
    const file = path.join(__dirname, '../../modules/tvbeam-cast/android/src/main/java', `${PROVIDER.replace(/\./g, '/')}.kt`);
    const kotlin = fs.readFileSync(file, 'utf8');
    expect(kotlin).toContain(`package ${PROVIDER.replace(/\.\w+$/, '')}`);
    expect(kotlin).toContain('.setNotificationOptions(null)');
    expect(kotlin).toContain('.setMediaSessionEnabled(false)');
    expect(kotlin).toContain('.setResumeSavedSession(false)');
  });

  it('iPhone: sets its options before the SDK starts, once', () => {
    const src = castSetup(APP_DELEGATE, { disableDiscoveryAutostart: cast.iosDisableDiscoveryAutostart }).contents;
    const out = addIosOptions(src);
    const at = (s) => out.indexOf(s);
    expect(at('options.physicalVolumeButtonsWillControlDeviceVolume = true')).toBeGreaterThan(at('let options = GCKCastOptions('));
    expect(at('options.disableAnalyticsLogging = true')).toBeLessThan(at('GCKCastContext.setSharedInstanceWith(options)'));
    expect(addIosOptions(out)).toBe(out);
  });

  it('iPhone: no search, so no local network question, before S-10', () => {
    expect(cast.iosDisableDiscoveryAutostart).toBe(true);
    const src = castSetup(APP_DELEGATE, { disableDiscoveryAutostart: cast.iosDisableDiscoveryAutostart }).contents;
    expect(src).toContain('options.disableDiscoveryAutostart = true');
  });

  it('says so when there is nothing to change, instead of building an app without these settings', () => {
    expect(() => setOptionsProvider({ manifest: { application: [{}] } })).toThrow('withCastOptions');
    expect(() => addIosOptions(APP_DELEGATE)).toThrow('withCastOptions');
  });
});
