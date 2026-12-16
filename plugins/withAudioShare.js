/**
 * "Share to TVBeam" for music: expo-share-intent's filter list has no audio type, so audio goes on the same intent filters here.
 * Must stand BEFORE expo-share-intent in app.json: mods run in reverse plugin order. */
const { withAndroidManifest } = require('expo/config-plugins');

const ACTIONS = ['android.intent.action.SEND', 'android.intent.action.SEND_MULTIPLE'];

/** Adds `audio/*` to every SEND / SEND_MULTIPLE filter of MainActivity that has a MIME type. */
function addAudio(manifest) {
  const main = manifest.manifest.application?.[0]?.activity?.find((a) => a.$['android:name'] === '.MainActivity');
  if (!main) throw new Error('withAudioShare: .MainActivity not found in the manifest');
  for (const f of main['intent-filter'] ?? []) {
    const share = (f.action ?? []).some((a) => ACTIONS.includes(a.$['android:name']));
    const types = (f.data ?? []).map((d) => d.$['android:mimeType']).filter(Boolean);
    if (share && types.length && !types.includes('audio/*')) f.data.push({ $: { 'android:mimeType': 'audio/*' } });
  }
  return manifest;
}

module.exports = (config) =>
  withAndroidManifest(config, (cfg) => {
    cfg.modResults = addAudio(cfg.modResults);
    return cfg;
  });
module.exports.addAudio = addAudio;
