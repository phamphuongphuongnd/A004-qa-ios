import { Button } from '../Button';
import { draw, flat } from '../testing';

jest.mock('expo-router', () => ({}));

it('icon and words of a button stand in the middle, or at the left when asked ("Cast all" of S-08)', async () => {
  const d = await draw(
    <>
      <Button full label="Try again" onPress={() => undefined} />
      <Button full align="start" icon="tv" label="Cast all" onPress={() => undefined} />
    </>,
  );
  const pills = d.all().map((n) => flat(n.props.style)).filter((s) => s.flexDirection === 'row' && s.borderRadius === 26);
  expect(pills.map((s) => s.justifyContent)).toEqual(['center', 'flex-start']);
  await d.unmount();
});
