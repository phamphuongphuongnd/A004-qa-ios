/** For the tests of src/ui: draws something at a given window and text size, finds things in what was drawn. */
import { act, type ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot } from 'test-renderer';

import { AppearanceProvider, type ThemePreference } from './appearance';

export type Node = { type?: string; props: Record<string, any>; children?: (Node | string)[] };

export async function draw(ui: ReactElement, { theme = 'light', height = 780, width = 360 }: { theme?: ThemePreference; width?: number; height?: number } = {}) {
  const metrics = { frame: { x: 0, y: 0, width, height }, insets: { top: 30, left: 0, right: 0, bottom: 20 } };
  const wrap = (el: ReactElement) => (
    <SafeAreaProvider initialMetrics={metrics}>
      <AppearanceProvider preference={theme}>{el}</AppearanceProvider>
    </SafeAreaProvider>
  );
  const root = createRoot();
  await act(async () => root.render(wrap(ui)));
  return {
    all: () => nodesOf(root.container.toJSON() as Node | Node[] | null),
    update: (el: ReactElement) => act(async () => root.render(wrap(el))),
    unmount: () => act(async () => root.unmount()),
  };
}

export function nodesOf(n: Node | Node[] | string | null | undefined, out: Node[] = []): Node[] {
  if (!n || typeof n === 'string') return out;
  if (Array.isArray(n)) n.forEach((x) => nodesOf(x, out));
  else {
    out.push(n);
    n.children?.forEach((x) => nodesOf(x, out));
  }
  return out;
}
export const flat = (style: unknown): Record<string, any> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style && typeof style === 'object' ? (style as Record<string, any>) : {};
export const textOf = (n: Node | string): string => (typeof n === 'string' ? n : (n.children ?? []).map(textOf).join(''));
const holds = (n: Node, target: Node): boolean => n === target || !!n.children?.some((c) => typeof c !== 'string' && holds(c, target));
/**
 * For each view around `target`: does the phone make a real view of it? React Native leaves out views that draw nothing
 * (ViewShadowNode.cpp). One that becomes real, or stops being so, while a finger is on it takes everything inside off the
 * screen and puts it back: the gesture inside is cancelled. So this must be the same before and after a row is lifted.
 */
export function realViewsAround(all: Node[], target: Node | undefined): boolean[] {
  const around = all.filter((n) => target && n !== target && holds(n, target));
  // Each `d.all()` makes new nodes: the target has to come from this very `all`.
  if (!around.length) throw new Error('nothing around it: is the target from another all()?');
  return around.map(({ props: p }) => {
    const s = flat(p.style);
    return p.collapsable === false || !!p.testID || !!p.onLayout || (s.opacity ?? 1) !== 1 || !!s.transform || !!s.backgroundColor || s.overflow === 'hidden';
  });
}
export const byId = (all: Node[], id: string) => all.find((n) => n.props.testID === id);
export const byLabel = (all: Node[], label: string) => all.find((n) => n.props.accessibilityLabel === label);
/** A tap, the way a Pressable gets it from the system. */
export async function tap(n: Node | undefined) {
  if (!n) throw new Error('nothing to tap');
  await act(async () => n.props.onClick({ stopPropagation: () => undefined, nativeEvent: {} }));
}
