import { readFileSync } from 'fs';
import { join } from 'path';

/** perf5: the app does not ship reanimated / worklets (never imported; npm re-installs them as peers of expo-router's drawer). */
const root = join(__dirname, '..', '..');

describe('reanimated / worklets stay out of the build (perf5)', () => {
  it('are not dependencies of the app', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['react-native-reanimated']).toBeUndefined();
    // iOS-06: RNGestureHandler 3.x's podspec requires the RNWorklets pod, so the package stays (Android never links it).
    expect(pkg.dependencies['react-native-worklets']).toBeDefined();
  });

  it('are blocked from the bundle (Windows and POSIX paths) and from native autolinking', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const metro = require('../../metro.config.js') as { resolver: { blockList: RegExp[] } };
    const rule = metro.resolver.blockList.find((r) => String(r).includes('worklets'))!;
    const sep = '\\';
    const windows = ['C:', 'a', 'node_modules', 'react-native-reanimated', 'src', 'x.js'].join(sep);
    expect(rule.test(windows)).toBe(true);
    expect(rule.test('/a/node_modules/react-native-worklets/y.js')).toBe(true);
    expect(rule.test(['C:', 'a', 'node_modules', 'react-native-screens', 'y.js'].join(sep))).toBe(false);

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('../../react-native.config.js') as { dependencies: Record<string, { platforms: Record<string, null> }> };
    expect(rn.dependencies['react-native-reanimated']!.platforms.android).toBeNull();
    expect(rn.dependencies['react-native-worklets']!.platforms.android).toBeNull();
    // iOS must still link worklets (pod dependency of RNGestureHandler) — iOS-06.
    expect(rn.dependencies['react-native-worklets']!.platforms.ios).toBeUndefined();
    expect(rn.dependencies['react-native-reanimated']!.platforms.ios).toBeNull();
    // Loading metro.config.js (expo/metro-config) takes ~3 s of jest's 5 s default on a loaded machine: give it room.
  }, 30_000);
});
