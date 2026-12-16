/**
 * app.json + the one build-time switch. TVBEAM_IOS_MULTICAST=1 once Apple has granted
 * `com.apple.developer.networking.multicast` (docs/adr/0002): adds the entitlement and turns DLNA on in the iPhone app.
 */
module.exports = ({ config }) => {
  const iosMulticast = process.env.TVBEAM_IOS_MULTICAST === '1';
  if (iosMulticast) {
    config.ios.entitlements = { ...config.ios.entitlements, 'com.apple.developer.networking.multicast': true };
  }
  return { ...config, extra: { ...config.extra, iosMulticast } };
};
