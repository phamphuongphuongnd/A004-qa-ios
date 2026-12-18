import { draw, flat, textOf } from '../testing';
import { Txt } from '../Txt';

let mockScale = 2;
jest.mock('../platform', () => ({ IS_ANDROID: true, IS_IOS: false }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ width: 411, height: 914, scale: 2.6, fontScale: mockScale }) }));

it('Android, big text: the line is left to the font, also where a screen set its own; not where the text does not scale', async () => {
  const lines = async () => {
    const d = await draw(
      <>
        <Txt kind="titleLg">a</Txt>
        <Txt style={{ fontSize: 26, lineHeight: 34 }}>b</Txt>
        <Txt allowFontScaling={false} style={{ fontSize: 12, lineHeight: 16 }}>
          c
        </Txt>
      </>,
    );
    const found = d.all().filter((n) => n.type === 'Text').map((n) => [textOf(n), flat(n.props.style).lineHeight]);
    await d.unmount();
    return found;
  };
  expect(await lines()).toEqual([['a', undefined], ['b', undefined], ['c', 16]]);
  mockScale = 1.15;
  expect(await lines()).toEqual([['a', 29], ['b', 34], ['c', 16]]);
});
