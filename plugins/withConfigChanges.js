/**
 * B-05: changing the phone's text size or display size while the app is open recreated MainActivity, so the app came
 * back on Today and lost the screen (and any half-typed form). The activity now handles `fontScale` and `density`
 * itself. React Native lays text out again at once (native), but its JS-side `fontScale` (useWindowDimensions, which our
 * text-size layout rules read) is only refreshed in DeviceInfoModule.onHostResume — never, with no restart — so a live
 * change left layouts decided by the old size (A13: amounts stayed beside the job number at 200 %). MainActivity
 * therefore calls onHostResume of that module after every configuration change. Android only — iOS has no such restart.
 */
const { withAndroidManifest, withMainActivity } = require('expo/config-plugins');

const WANTED = ['fontScale', 'density'];

function addConfigChanges(value) {
  const have = (value ?? '').split('|').filter(Boolean);
  for (const w of WANTED) if (!have.includes(w)) have.push(w);
  return have.join('|');
}

const MARKER = 'B-05 refresh font scale';
const REFRESH = `    // ${MARKER}: DeviceInfoModule re-reads fontScale only on resume; a configuration change handled in place never resumes.
    // (DeviceInfoModule is an internal Kotlin class: reached by its name, as the LifecycleEventListener it is.)
    ((application as? com.facebook.react.ReactApplication)?.reactHost?.currentReactContext
      ?.getNativeModule("DeviceInfo") as? com.facebook.react.bridge.LifecycleEventListener)?.onHostResume()
`;

/** Adds the refresh call to MainActivity.onConfigurationChanged (creating the override when there is none). */
function addFontScaleRefresh(src) {
  if (src.includes(MARKER)) return src;
  const existing = /(override fun onConfigurationChanged\(newConfig: [\w.]+\) \{\r?\n\s*super\.onConfigurationChanged\(newConfig\)\r?\n)/;
  if (existing.test(src)) return src.replace(existing, `$1${REFRESH}`);
  const close = src.lastIndexOf('}');
  if (close < 0) throw new Error('withConfigChanges: MainActivity.kt has no closing brace');
  return `${src.slice(0, close)}
  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
${REFRESH}  }
${src.slice(close)}`;
}

module.exports = (config) =>
  withMainActivity(
    withAndroidManifest(config, (cfg) => {
      const app = cfg.modResults.manifest.application?.[0];
      const main = app?.activity?.find((a) => a.$['android:name'] === '.MainActivity');
      if (!main) throw new Error('withConfigChanges: .MainActivity not found in the manifest');
      main.$['android:configChanges'] = addConfigChanges(main.$['android:configChanges']);
      return cfg;
    }),
    (cfg) => {
      if (cfg.modResults.language !== 'kt') throw new Error('withConfigChanges: MainActivity must be Kotlin');
      cfg.modResults.contents = addFontScaleRefresh(cfg.modResults.contents);
      return cfg;
    },
  );
module.exports.addConfigChanges = addConfigChanges;
module.exports.addFontScaleRefresh = addFontScaleRefresh;
