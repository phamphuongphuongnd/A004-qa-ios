/**
 * perf5: react-native-reanimated / react-native-worklets are not used by the app's code. npm installs them again as peers of
 * react-native-drawer-layout (expo-router), and autolinking would put their native code (worklet runtimes, ~MBs) back
 * into the APK. Metro blocks them too (metro.config.js); react-native-gesture-handler then runs its callbacks on the JS
 * thread, as before.
 */
module.exports = {
  dependencies: {
    'react-native-reanimated': { platforms: { android: null, ios: null } },
    // iOS keeps worklets: the RNGestureHandler 3.x podspec depends on the RNWorklets pod (iOS-06); only Android drops it.
    'react-native-worklets': { platforms: { android: null } },
  },
};
