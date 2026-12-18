import { Button } from '../Button';
import { draw, textOf } from '../testing';

jest.mock('expo-router', () => ({}));

it('the icon of a button can follow the words ("+10 s" and the arrow that goes on)', async () => {
  const d = await draw(
    <>
      <Button label="-10 s" icon="undo" onPress={() => undefined} />
      <Button label="+10 s" iconEnd="redo" onPress={() => undefined} />
    </>,
  );
  const all = d.all();
  const at = (pred: (n: (typeof all)[number]) => boolean) => all.findIndex(pred);
  const svg = (from: number) => all.findIndex((n, i) => i > from && !!n.type?.includes('Svg'));
  const first = at((n) => n.type === 'Text' && textOf(n) === '-10 s');
  const second = at((n) => n.type === 'Text' && textOf(n) === '+10 s');
  expect(svg(0)).toBeLessThan(first); // before the words
  expect(svg(second)).toBeGreaterThan(second); // after the words
  expect(svg(second)).toBeGreaterThan(first);
  await d.unmount();
});
