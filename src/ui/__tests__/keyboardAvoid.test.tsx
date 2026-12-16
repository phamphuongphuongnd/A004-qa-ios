import { act, type ReactElement } from 'react';
import { Text, TextInput } from 'react-native';
import { createRoot } from 'test-renderer';

import { KeyboardAvoid, KeyboardScrollView, useKeyboardAwarePadding } from '../keyboardAvoid';
import { sheetOverlayOnAndroid, sheetRouteOptions } from '../sheetOptions';
import { FOCUS_MARGIN, focusScrollDelta, keyboardTop, onFieldFocus, reportFieldFocus, type FieldFocusTarget } from '../keyboard';

/**
 * B-47 (A13, Android 14, "Set up your shop"): the number keypad covered every field under "Offsite Ads fee" and the form
 * did not scroll to the focused one — edge-to-edge Android does not resize the window, so `adjustResize` does nothing.
 * One mechanism for every form: `KeyboardAvoid` (bottom padding = the part of the form under the keyboard) +
 * `KeyboardScrollView` (focused field's block scrolled above the keyboard). Jest has no layout engine, so the measuring
 * hook is mocked and the pure maths is checked on its own; the screens were tried on the emulator (BUGS.md B-47).
 */
let mockOverlap = 0;
let mockPlatform: 'ios' | 'android' = 'android';
jest.mock('../keyboard', () => ({
  ...jest.requireActual('../keyboard'),
  useKeyboardOverlap: () => ({ overlap: mockOverlap, onLayout: jest.fn() }),
}));
jest.mock('../platform', () => ({
  get IS_IOS() {
    return mockPlatform === 'ios';
  },
  get IS_ANDROID() {
    return mockPlatform === 'android';
  },
}));

type Json = { type?: string; props?: Record<string, unknown>; children?: unknown[] } | string | null;
const nodes = (n: Json, out: Exclude<Json, string | null>[] = []) => {
  if (!n || typeof n === 'string') return out;
  out.push(n);
  (n.children ?? []).forEach((c) => nodes(c as Json, out));
  return out;
};
const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style && typeof style === 'object' ? (style as Record<string, unknown>) : {};

describe('keyboardTop', () => {
  it('takes the higher of the two values Android reports; null when the keyboard is down', () => {
    expect(keyboardTop({ screenY: 1400, height: 1000 }, 2400)).toBe(1400);
    // Samsung edge-to-edge: screenY too low (under the keyboard) → screen height − keyboard height wins
    expect(keyboardTop({ screenY: 2400, height: 900 }, 2400)).toBe(1500);
    expect(keyboardTop(null, 2400)).toBeNull();
    expect(keyboardTop({ screenY: 2400, height: 0 }, 2400)).toBeNull();
  });
});

describe('focusScrollDelta', () => {
  const view = { y: 100, height: 700 }; // window 100 … 800
  it('0 when the field block is already above the keyboard', () => {
    expect(focusScrollDelta({ y: 300, height: 120 }, view, 600)).toBe(0);
  });
  it('field behind the keyboard: scrolls it up to sit FOCUS_MARGIN above the keyboard', () => {
    // block bottom 700 vs keyboard top 600 → 100 + margin
    expect(focusScrollDelta({ y: 580, height: 120 }, view, 600)).toBe(700 - (600 - FOCUS_MARGIN));
  });
  it('keyboard down: only the scroll view bottom counts', () => {
    expect(focusScrollDelta({ y: 760, height: 120 }, view, null)).toBe(880 - (800 - FOCUS_MARGIN));
    expect(focusScrollDelta({ y: 400, height: 100 }, view, null)).toBe(0);
  });
  it('block above the visible top scrolls back down (negative)', () => {
    expect(focusScrollDelta({ y: 60, height: 100 }, view, 600)).toBe(60 - (100 + FOCUS_MARGIN));
  });
  it('block taller than the room: aligned to the top so the input right under the label stays visible', () => {
    expect(focusScrollDelta({ y: 500, height: 600 }, { y: 100, height: 300 }, 400)).toBe(500 - (100 + FOCUS_MARGIN));
  });
  it('the view already shrunk above the keyboard (KeyboardAvoid padding) gives the same answer', () => {
    // visible bottom 600 either way
    expect(focusScrollDelta({ y: 580, height: 120 }, { y: 100, height: 500 }, 600)).toBe(focusScrollDelta({ y: 580, height: 120 }, view, 600));
  });
});

describe('field focus reports', () => {
  it('reports reach listeners until they unsubscribe; null is ignored', () => {
    const seen: unknown[] = [];
    const off = onFieldFocus((t) => seen.push(t));
    const target: FieldFocusTarget = { measureInWindow: jest.fn() };
    reportFieldFocus(target);
    reportFieldFocus(null);
    off();
    reportFieldFocus(target);
    expect(seen).toEqual([target]);
  });
});

describe('KeyboardAvoid / KeyboardScrollView', () => {
  afterEach(() => {
    mockOverlap = 0;
    mockPlatform = 'android';
  });

  async function render(ui: ReactElement) {
    const root = createRoot();
    await act(async () => root.render(ui));
    return root;
  }

  it('Android: bottom padding = overlap + gap while the keyboard covers the form, the style padding otherwise', async () => {
    const view = (
      <KeyboardAvoid testID="form" keyboardGap={12} style={{ flex: 1, paddingBottom: 40 }}>
        <Text>Field</Text>
      </KeyboardAvoid>
    );
    let root = await render(view);
    let form = nodes(root.container.toJSON() as Json).find((n) => n.props?.testID === 'form')!;
    expect(flat(form.props!.style)).toMatchObject({ flex: 1, paddingBottom: 40 });
    await act(async () => root.unmount());

    mockOverlap = 300;
    root = await render(view);
    form = nodes(root.container.toJSON() as Json).find((n) => n.props?.testID === 'form')!;
    expect(flat(form.props!.style)).toMatchObject({ flex: 1, paddingBottom: 312 });
    await act(async () => root.unmount());
  });

  it('Android: a footer drops the navigation-bar padding once the keyboard covers it', async () => {
    function Footer() {
      return <Text testID="pad">{String(useKeyboardAwarePadding(36))}</Text>;
    }
    const view = (
      <KeyboardAvoid>
        <Footer />
      </KeyboardAvoid>
    );
    let root = await render(view);
    expect(nodes(root.container.toJSON() as Json).find((n) => n.props?.testID === 'pad')!.children).toEqual(['36']);
    await act(async () => root.unmount());
    mockOverlap = 280;
    root = await render(view);
    expect(nodes(root.container.toJSON() as Json).find((n) => n.props?.testID === 'pad')!.children).toEqual(['12']);
    await act(async () => root.unmount());
  });

  it('iOS: unchanged — KeyboardAvoidingView "padding", or a plain View for `ios="none"`', async () => {
    mockPlatform = 'ios';
    mockOverlap = 300; // ignored on iOS
    let root = await render(
      <KeyboardAvoid testID="form" style={{ flex: 1 }}>
        <Text>Field</Text>
      </KeyboardAvoid>,
    );
    let form = nodes(root.container.toJSON() as Json).find((n) => n.props?.testID === 'form')!;
    expect(flat(form.props!.style)).not.toHaveProperty('paddingBottom', 312);
    await act(async () => root.unmount());

    root = await render(
      <KeyboardAvoid ios="none" testID="form" style={{ flex: 1 }}>
        <Text>Field</Text>
      </KeyboardAvoid>,
    );
    form = nodes(root.container.toJSON() as Json).find((n) => n.props?.testID === 'form')!;
    expect(flat(form.props!.style)).toEqual({ flex: 1 });
    await act(async () => root.unmount());

    function Footer() {
      return <Text testID="pad">{String(useKeyboardAwarePadding(36))}</Text>;
    }
    root = await render(
      <KeyboardAvoid>
        <Footer />
      </KeyboardAvoid>,
    );
    expect(nodes(root.container.toJSON() as Json).find((n) => n.props?.testID === 'pad')!.children).toEqual(['36']);
    await act(async () => root.unmount());
  });

  it('Android scroll view: a field focus report scrolls its block above the keyboard; another scroll view ignores it', async () => {
    jest.useFakeTimers();
    const fake = jest.requireActual('react-native') as typeof import('react-native');
    jest.spyOn(fake.Keyboard, 'metrics').mockReturnValue({ screenX: 0, screenY: 1500, width: 1080, height: 900 });
    jest.spyOn(fake.Dimensions, 'get').mockReturnValue({ width: 1080, height: 2400, scale: 1, fontScale: 1 });
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({} as never);

    let scrolled: number | null = null;
    const scrollTo = jest.fn((o: { y: number }) => (scrolled = o.y));
    const refs: { current: unknown } = { current: null };
    const root = await render(
      <KeyboardScrollView
        ref={(node) => {
          refs.current = node;
          if (node) {
            Object.assign(node as object, {
              scrollTo,
              getInnerViewRef: () => ({ id: 'inner' }),
              measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 100, 1080, 2000),
            });
          }
        }}
      >
        <Text>Field</Text>
      </KeyboardScrollView>,
    );

    const inside: FieldFocusTarget & { measureLayout: (to: unknown, ok: () => void, fail: () => void) => void } = {
      measureInWindow: (cb) => cb(0, 1450, 900, 200), // block 1450 … 1650, keyboard top 1500
      measureLayout: (_to, ok) => ok(),
    };
    await act(async () => reportFieldFocus(inside));
    await act(async () => jest.advanceTimersByTime(120));
    // bottom 1650 → keyboard top 1500 − margin 16 → 166 further
    expect(scrollTo).toHaveBeenCalledWith({ y: 166, animated: true });

    scrollTo.mockClear();
    const elsewhere = { ...inside, measureLayout: (_to: unknown, _ok: () => void, fail: () => void) => fail() };
    await act(async () => reportFieldFocus(elsewhere));
    await act(async () => jest.advanceTimersByTime(500));
    expect(scrollTo).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
    expect(scrolled).toBe(166);
  });
});

describe('sheet routes with text fields', () => {
  afterEach(() => {
    mockPlatform = 'android';
  });
  it('Android: a transparent modal route drawn as a dimmed bottom sheet (B-47: a fit-to-contents native sheet cannot grow reliably for the keyboard; B-51: a full-height native one stuck to the top edge); other sheets and iOS unchanged', () => {
    const overlay = { presentation: 'transparentModal', animation: 'fade_from_bottom', contentStyle: { backgroundColor: 'transparent' } };
    expect(sheetRouteOptions(1, true)).toEqual(overlay);
    expect(sheetOverlayOnAndroid(1, true)).toBe(true);
    // no fields: still a native fit-to-contents sheet at 100 %, the overlay from 130 % text
    expect(sheetRouteOptions(1)).toEqual({ presentation: 'formSheet', sheetAllowedDetents: 'fitToContents' });
    expect(sheetOverlayOnAndroid(1, false)).toBe(false);
    expect(sheetRouteOptions(1.2999999523)).toEqual(overlay);
    mockPlatform = 'ios';
    expect(sheetRouteOptions(1, true)).toEqual({ presentation: 'formSheet', sheetAllowedDetents: 'fitToContents' });
    expect(sheetRouteOptions(3.1, true)).toMatchObject({ presentation: 'formSheet', sheetAllowedDetents: [1.0] });
    expect(sheetOverlayOnAndroid(3.1, true)).toBe(false);
  });
});
