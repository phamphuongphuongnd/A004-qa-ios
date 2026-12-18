import { SHADE } from '../Stage';
import { Shade, shadeCss } from '../Shade';
import { draw, flat } from '../testing';

jest.mock('expo-router', () => ({}));

it('the CSS of the shade: stops from clear to dark, colour of the screen', () => {
  expect(shadeCss('#000000', [[0.3, 0], [0.62, 0.5], [1, 0.72]])).toBe('linear-gradient(to bottom, rgba(0, 0, 0, 0) 30%, rgba(0, 0, 0, 0.5) 62%, rgba(0, 0, 0, 0.72) 100%)');
  expect(shadeCss('#000000', SHADE)).toContain('rgba(0, 0, 0, 0.93) 100%');
});

it('it is a background of the view that fills its parent: no size of its own to get wrong', async () => {
  const d = await draw(<Shade color="#000000" stops={[[0, 0], [1, 0.7]]} />);
  const view = d.all().find((n) => String(flat(n.props.style).backgroundImage ?? '').startsWith('linear-gradient'))!;
  const style = flat(view.props.style);
  expect([style.position, style.left, style.right, style.top, style.bottom]).toEqual(['absolute', 0, 0, 0, 0]);
  expect(style.width).toBeUndefined();
  expect(view.props.pointerEvents).toBe('none');
  await d.unmount();
});
