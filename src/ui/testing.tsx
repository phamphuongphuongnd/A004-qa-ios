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
export const byId = (all: Node[], id: string) => all.find((n) => n.props.testID === id);
export const byLabel = (all: Node[], label: string) => all.find((n) => n.props.accessibilityLabel === label);
/** A tap, the way a Pressable gets it from the system. */
export async function tap(n: Node | undefined) {
  if (!n) throw new Error('nothing to tap');
  await act(async () => n.props.onClick({ stopPropagation: () => undefined, nativeEvent: {} }));
}
