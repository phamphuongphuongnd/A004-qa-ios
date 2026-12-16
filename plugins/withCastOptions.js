/**
 * Google Cast SDK settings that react-native-google-cast gives no option for (lane L4).
 * - Android: TVBeam's own OptionsProvider (modules/tvbeam-cast): no Cast notification, no Cast media session (lane L6
 *   draws both) and no session resumed by the SDK at app start (product.md §3.6).
 * - iPhone: the volume buttons change the TV's volume while casting (§3.8), and no diagnostics are sent to Google.
 * Must stand BEFORE react-native-google-cast in app.json: mods run in reverse plugin order.
 */
const { withAndroidManifest, withAppDelegate } = require('expo/config-plugins');

const KEY = 'com.google.android.gms.cast.framework.OPTIONS_PROVIDER_CLASS_NAME';
const PROVIDER = 'com.mandaglobalvn.tvbeam.cast.TVBeamCastOptionsProvider';

function setOptionsProvider(manifest) {
  const row = manifest.manifest.application?.[0]?.['meta-data']?.find((m) => m.$['android:name'] === KEY);
  if (!row) throw new Error('withCastOptions: put it before react-native-google-cast in app.json');
  row.$['android:value'] = PROVIDER;
  return manifest;
}

const ANCHOR = /^( *)GCKCastContext\.setSharedInstanceWith\(options\)$/m;
const LINES = ['options.physicalVolumeButtonsWillControlDeviceVolume = true', 'options.disableAnalyticsLogging = true'];

function addIosOptions(src) {
  if (src.includes(LINES[0])) return src;
  if (!ANCHOR.test(src)) {
    throw new Error('withCastOptions: Cast setup not found in AppDelegate.swift: put it before react-native-google-cast in app.json, or that plugin has changed');
  }
  return src.replace(ANCHOR, (line, indent) => [...LINES.map((l) => indent + l), line].join('\n'));
}

module.exports = (config) =>
  withAppDelegate(
    withAndroidManifest(config, (cfg) => {
      cfg.modResults = setOptionsProvider(cfg.modResults);
      return cfg;
    }),
    (cfg) => {
      cfg.modResults.contents = addIosOptions(cfg.modResults.contents);
      return cfg;
    },
  );
module.exports.setOptionsProvider = setOptionsProvider;
module.exports.addIosOptions = addIosOptions;
module.exports.KEY = KEY;
module.exports.PROVIDER = PROVIDER;
