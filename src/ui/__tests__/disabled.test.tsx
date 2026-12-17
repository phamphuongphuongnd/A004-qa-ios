/** A button that is dead but says why still takes the tap, and the screen reader hears that it is disabled (L6, 17/12). */
import { act } from 'react';

import { Button, IconButton } from '../Button';
import { byLabel, draw, tap } from '../testing';
import { hideToast, toasts } from '../toasts';

it('disabled + why: told as disabled, the tap shows the reason; no why: really off', async () => {
  hideToast();
  const press = jest.fn();
  const d = await draw(
    <>
      <Button label="Try anyway" disabled why="Not now." onPress={press} />
      <IconButton icon="next" label="Next" disabled onPress={press} />
    </>,
  );
  const withWhy = byLabel(d.all(), 'Try anyway')!;
  expect(withWhy.props.accessibilityState.disabled).toBe(true);
  expect(withWhy.props.accessibilityHint).toBe('Not now.');
  await tap(withWhy);
  expect(toasts.get()?.message).toBe('Not now.');
  expect(press).not.toHaveBeenCalled();
  expect(byLabel(d.all(), 'Next')!.props.accessibilityState.disabled).toBe(true);
  await act(async () => hideToast());
  await d.unmount();
});
