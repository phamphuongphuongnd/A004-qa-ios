/** Jest only: the rules every drawn screen keeps (as src/ui/__tests__/gallery.test.tsx), and the windows they are drawn in. */
import { flat, nodesOf, textOf, type Node } from '@/ui/testing';
import { HIT } from '@/ui/tokens';

export const WINDOWS = [
  { width: 360, height: 800, fontScale: 1 },
  { width: 411, height: 891, fontScale: 2 },
  { width: 320, height: 640, fontScale: 1 },
  { width: 320, height: 640, fontScale: 2 },
  { width: 1280, height: 800, fontScale: 1 },
];
/** For `jest.mock('react-native/Libraries/Utilities/useWindowDimensions')`. */
export const screenWindow = { now: { width: 360, height: 800, scale: 3, fontScale: 1 } };
export const pressable = (n: Node) => (typeof n.props.onClick === 'function' || typeof n.props.onAccessibilityAction === 'function') && n.props.accessible !== false;
export const namesOf = (all: Node[]) => all.filter(pressable).map((n) => n.props.accessibilityLabel as string);
export const words = (all: Node[]) => all.filter((n) => n.type === 'Text').map((n) => textOf(n));

/** 48 dp to touch, a name for the screen reader, no raw text key, no button in a button. */
export function checkButtons(all: Node[]): void {
  const buttons = all.filter(pressable);
  expect(buttons.length).toBeGreaterThan(0);
  for (const b of buttons) {
    const name = b.props.accessibilityLabel as string;
    expect(name).toMatch(/\S/);
    const s = flat(b.props.style);
    if (b.props.testID !== 'sheet-handle') expect({ name, high: (s.height ?? s.minHeight) >= HIT, wide: typeof s.width !== 'number' || s.width >= HIT }).toEqual({ name, high: true, wide: true });
    expect(b.props.hitSlop).toBeUndefined();
    expect({ name, inside: nodesOf(b).slice(1).filter(pressable).length }).toEqual({ name, inside: 0 });
  }
  for (const s of words(all)) expect(s).not.toMatch(/undefined|\{\{|^[a-z0-9]+[.:][a-z0-9.]+$/);
}
