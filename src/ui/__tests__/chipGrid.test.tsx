import { Chips, gridFits } from '../Chips';
import { byLabel, draw, flat } from '../testing';

jest.mock('expo-router', () => ({}));
let mockScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ ...jest.requireActual('react-native').Dimensions.get('window'), fontScale: mockScale }) }));

const SECONDS = [3, 5, 10, 15, 30, 60].map((s) => ({ value: s, label: `${s} s` }));

it('six chips stand in one row of equal columns, each at least 48 wide to touch; else they wrap', () => {
  // 411 dp: 371 of room (24 each side) · 360 dp: 312 · 320 dp: 272 (45 a column: too narrow) · big text: wrap
  expect([gridFits(6, 1, 371), gridFits(6, 1, 312), gridFits(6, 1, 272), gridFits(6, 1.3, 371), gridFits(7, 1, 600), gridFits(6, 1, null)]).toEqual([true, true, false, false, false, true]);
  expect(gridFits(6, 1.15, 300)).toBe(true);
  expect([gridFits(5, 1, 371, 10), gridFits(5, 1, 371, 5), gridFits(5, 1, 371, 6)]).toEqual([false, true, false]); // "Android TV" is not a number of seconds
});

const textScale = (fontScale: number) => void (mockScale = fontScale);
afterEach(() => void (mockScale = 1));

it('drawn: the chips fill the row evenly, and the touch frame is 48 high', async () => {
  textScale(1);
  const d = await draw(<Chips wrap label="Time per photo" items={SECONDS} value={5} onChange={() => undefined} style={{ paddingHorizontal: 20 }} />, { width: 411 });
  const first = byLabel(d.all(), '3 s')!;
  const style = flat(first.props.style);
  expect(style.flexGrow).toBe(1);
  expect(style.minHeight).toBe(48);
  expect(style.minWidth).toBe(48);
  await d.unmount();
});

it('at big text they wrap as before', async () => {
  textScale(2);
  const d = await draw(<Chips wrap label="Time per photo" items={SECONDS} value={5} onChange={() => undefined} />);
  const first = byLabel(d.all(), '3 s')!;
  const style = flat(first.props.style);
  expect(style.flexGrow).toBeUndefined();
  await d.unmount();
});

it('"Manual" after the six: they keep their row of equal columns, Manual goes under them; at big text all wrap', async () => {
  const manual = { value: 0, label: 'Manual' };
  const d = await draw(<Chips wrap label="Time per photo" items={SECONDS} last={manual} value={0} onChange={() => undefined} style={{ paddingHorizontal: 20 }} />, { width: 411 });
  expect([flat(byLabel(d.all(), '3 s')!.props.style).flexGrow, flat(byLabel(d.all(), 'Manual')!.props.style).flexGrow]).toEqual([1, undefined]);
  expect(byLabel(d.all(), 'Manual')!.props.accessibilityState).toEqual({ checked: true });
  await d.unmount();
  textScale(2);
  const big = await draw(<Chips wrap label="Time per photo" items={SECONDS} last={manual} value={5} onChange={() => undefined} />);
  expect(flat(byLabel(big.all(), '3 s')!.props.style).flexGrow).toBeUndefined();
  expect(byLabel(big.all(), 'Manual')).toBeDefined();
  await big.unmount();
});
