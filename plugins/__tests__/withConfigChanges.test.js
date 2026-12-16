const { addConfigChanges, addFontScaleRefresh } = require('../withConfigChanges');
const { addTabletRotation } = require('../withTabletRotation');

describe('withConfigChanges (B-05)', () => {
  it('adds fontScale and density once, keeping the existing flags', () => {
    const base = 'keyboard|keyboardHidden|orientation|screenSize|uiMode';
    const out = addConfigChanges(base);
    expect(out).toBe(`${base}|fontScale|density`);
    expect(addConfigChanges(out)).toBe(out);
  });
  it('works when the attribute is missing', () => {
    expect(addConfigChanges(undefined)).toBe('fontScale|density');
  });
});

describe('font scale refresh in MainActivity (B-05)', () => {
  const MAIN = `class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;
  it('adds an onConfigurationChanged override when there is none, once', () => {
    const out = addFontScaleRefresh(MAIN);
    expect(out).toContain('override fun onConfigurationChanged');
    expect(out).toContain('getNativeModule("DeviceInfo")');
    expect(addFontScaleRefresh(out)).toBe(out);
  });
  it('goes into the override the tablet-rotation plugin already wrote (no second override)', () => {
    const out = addFontScaleRefresh(addTabletRotation(MAIN));
    expect(out.match(/override fun onConfigurationChanged/g)).toHaveLength(1);
    expect(out.indexOf('onHostResume()')).toBeGreaterThan(out.indexOf('override fun onConfigurationChanged'));
    expect(out.indexOf('onHostResume()')).toBeLessThan(out.indexOf('applyOrientationForScreen(newConfig)'));
  });
});
