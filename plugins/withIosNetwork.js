/**
 * iPhone local network (product.md §6). Expo's dev client writes its own Bonjour service and text; TVBeam needs these:
 * - Google Cast, Android TV remotes, Samsung and Fire TVs are found with Bonjour, which needs every service type listed.
 *   `_samsungmsf._tcp` and `_amzn-wplay._tcp` (Fire TV) come from other open projects, not from the makers: not tried
 *   with a real TV yet (docs/lanes/L5.md).
 * - Plain HTTP only to devices on the local network (DLNA and Samsung TVs); arbitrary loads stay off for App Review.
 */
const { withInfoPlist } = require('expo/config-plugins');

const SERVICES = ['_googlecast._tcp', '_CC1AD845._googlecast._tcp', '_androidtvremote2._tcp', '_samsungmsf._tcp', '_amzn-wplay._tcp'];
const WHY = 'TVBeam looks for TVs on your Wi-Fi and sends them the photos, videos and music you choose.';

function setNetworkPlist(plist) {
  plist.NSBonjourServices = SERVICES;
  plist.NSLocalNetworkUsageDescription = WHY;
  plist.NSAppTransportSecurity = { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true };
  return plist;
}

module.exports = (config) =>
  withInfoPlist(config, (cfg) => {
    setNetworkPlist(cfg.modResults);
    return cfg;
  });
module.exports.setNetworkPlist = setNetworkPlist;
module.exports.SERVICES = SERVICES;
