import { Platform } from 'react-native';

import { useSystemBarsStyle } from '../systemBars';
import { draw } from '../testing';

const mockSet = jest.fn((_light: boolean) => Promise.resolve());
jest.mock('expo', () => ({
  ...jest.requireActual<object>('expo'),
  requireOptionalNativeModule: (name: string) => (name === 'MetalfindSystemBars' ? { setBarsLight: (light: boolean) => mockSet(light) } : null),
}));

function Bars({ dark }: { dark: boolean }) {
  useSystemBarsStyle(dark);
  return null;
}

it('a dark screen over a light app: white icons, and dark ones again when it is gone', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const d = await draw(<Bars dark={false} />);
  expect(mockSet).toHaveBeenLastCalledWith(true);
  await d.update(
    <>
      <Bars dark={false} />
      <Bars key="player" dark />
    </>,
  );
  expect(mockSet).toHaveBeenLastCalledWith(false);
  await d.update(<Bars dark={false} />);
  expect(mockSet).toHaveBeenLastCalledWith(true);
  await d.unmount();
  jest.restoreAllMocks();
});
