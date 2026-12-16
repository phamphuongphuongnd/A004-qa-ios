import { act } from 'react';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot } from 'test-renderer';

import { SheetFrame, sheetFrameMaxHeight } from '../SheetFrame';

/**
 * B-51 (A13): S-09 / S-18 were native full-height sheets — content glued under the status bar, empty area below, no dim.
 * On Android they are transparent-modal routes now and `SheetFrame` draws the sheet: dim scrim (tap closes), content
 * anchored to the bottom with rounded top corners, never taller than the window minus the status bar. Jest has no layout
 * engine: this checks the structure and the height budget (the screens were tried on the emulator).
 */
let mockPlatform: 'ios' | 'android' = 'android';
let mockFontScale = 1;
jest.mock('../platform', () => ({
  get IS_IOS() {
    return mockPlatform === 'ios';
  },
  get IS_ANDROID() {
    return mockPlatform === 'android';
  },
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 780, scale: 3, fontScale: mockFontScale }),
}));

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 780 }, insets: { top: 30, left: 0, right: 0, bottom: 20 } };

type Json = { type?: string; props?: Record<string, unknown>; children?: unknown[] } | string | null;
function find(n: Json, testID: string): Exclude<Json, string | null> | null {
  if (!n || typeof n === 'string') return null;
  if (n.props?.testID === testID) return n;
  for (const c of n.children ?? []) {
    const hit = find(c as Json, testID);
    if (hit) return hit;
  }
  return null;
}
const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style && typeof style === 'object' ? (style as Record<string, unknown>) : {};

async function draw(props: { hasFields?: boolean; onBackdropPress?: () => void }) {
  const root = createRoot();
  await act(async () => {
    root.render(
      <SafeAreaProvider initialMetrics={METRICS}>
          <SheetFrame dimStyle={{ backgroundColor: 'red' }} style={{ maxWidth: 640 }} {...props}>
            <Text>Content</Text>
          </SheetFrame>
      </SafeAreaProvider>,
    );
  });
  const json = root.container.toJSON() as Json;
  await act(async () => root.unmount());
  return json;
}

afterEach(() => {
  mockPlatform = 'android';
  mockFontScale = 1;
});

describe('sheetFrameMaxHeight', () => {
  it('window minus the status bar and a gap (never under the notch)', () => {
    expect(sheetFrameMaxHeight(780, 30)).toBe(734);
    expect(sheetFrameMaxHeight(10, 30)).toBe(0);
  });
});

describe('SheetFrame', () => {
  it('Android sheet with fields: dim scrim + rounded bottom-anchored body capped below the status bar', async () => {
    const onBackdropPress = jest.fn();
    const json = await draw({ hasFields: true, onBackdropPress });
    const frame = find(json, 'sheet-frame');
    const scrim = find(json, 'sheet-scrim');
    const body = find(json, 'sheet-frame-body');
    expect(frame).toBeTruthy();
    expect(flat(frame!.props!.style)).toMatchObject({ flex: 1, justifyContent: 'flex-end' });
    expect(flat(scrim!.props!.style)).toMatchObject({ backgroundColor: 'red' });
    const style = flat(body!.props!.style);
    expect(style.maxHeight).toBe(780 - 30 - 16);
    expect(style.maxWidth).toBe(640);
  });

  it('draws nothing of its own for a native sheet: no fields at 100 % text, and iOS', async () => {
    expect(find(await draw({ hasFields: false }), 'sheet-frame')).toBeNull();
    mockPlatform = 'ios';
    expect(find(await draw({ hasFields: true }), 'sheet-frame')).toBeNull();
  });

  it('a sheet without fields becomes the overlay from 130 % text (native full-height detent stuck to the top)', async () => {
    mockFontScale = 1.3;
    expect(find(await draw({ hasFields: false }), 'sheet-frame')).toBeTruthy();
  });
});
