/**
 * The name under the icon in the iPhone share sheet. expo-share-intent has ONE option for that name and for the Xcode target and
 * its folder, so "TVBeam" there is the app's own target: the plugin then finds it "already exists", makes no extension, and writes
 * the extension's files over the app's (its privacy manifest too). So the target keeps the default name and only the name people
 * see is set here. Must stand BEFORE expo-share-intent in app.json: mods run in reverse plugin order.
 */
const fs = require('fs');
const path = require('path');
const { withXcodeProject } = require('expo/config-plugins');
const plist = require('@expo/plist').default;

const TARGET = 'ShareExtension';

module.exports = (config) =>
  withXcodeProject(config, (cfg) => {
    // Names of targets made in this run still have their quotes: pbxTargetByName would miss them.
    const targets = Object.values(cfg.modResults.pbxNativeTargetSection()).map((t) => String(t.name ?? '').replace(/"/g, ''));
    if (!targets.includes(TARGET)) throw new Error(`withIosShareName: expo-share-intent made no target "${TARGET}"`);
    const file = path.join(cfg.modRequest.platformProjectRoot, TARGET, `${TARGET}-Info.plist`);
    const info = plist.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, plist.build({ ...info, CFBundleDisplayName: cfg.name }));
    return cfg;
  });
module.exports.TARGET = TARGET;
