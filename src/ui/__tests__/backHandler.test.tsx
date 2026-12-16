/** B-03: useBackStep — system Back answered only while enabled; the latest handler runs; removed on disable / unmount. */
import { act } from 'react';
import { BackHandler } from 'react-native';
import { createRoot } from 'test-renderer';

import { useBackStep } from '../backHandler';

type Listener = () => boolean | null | undefined;
let listeners: Listener[] = [];
beforeEach(() => {
  listeners = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, l: Listener) => {
    listeners.push(l);
    return { remove: () => void (listeners = listeners.filter((x) => x !== l)) };
  }) as unknown as typeof BackHandler.addEventListener);
});
afterEach(() => jest.restoreAllMocks());

/** What the system does: newest listener first, the first `true` consumes Back. */
const pressBack = () => {
  for (let i = listeners.length - 1; i >= 0; i--) if (listeners[i]()) return true;
  return false;
};

function Probe({ enabled, onBack }: { enabled: boolean; onBack: () => boolean }) {
  useBackStep(enabled, onBack);
  return null;
}

it('is not registered while disabled, registered when enabled, removed again on disable and unmount', async () => {
  const root = createRoot();
  await act(async () => root.render(<Probe enabled={false} onBack={() => true} />));
  expect(listeners).toHaveLength(0);
  await act(async () => root.render(<Probe enabled onBack={() => true} />));
  expect(listeners).toHaveLength(1);
  await act(async () => root.render(<Probe enabled={false} onBack={() => true} />));
  expect(listeners).toHaveLength(0);
  await act(async () => root.render(<Probe enabled onBack={() => true} />));
  act(() => root.unmount());
  expect(listeners).toHaveLength(0);
});

it("answers with the latest handler's result (true consumes Back, false lets it go on)", async () => {
  const first = jest.fn(() => true);
  const second = jest.fn(() => false);
  const root = createRoot();
  await act(async () => root.render(<Probe enabled onBack={first} />));
  expect(pressBack()).toBe(true);
  expect(first).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Probe enabled onBack={second} />));
  expect(listeners).toHaveLength(1); // re-rendering with a new handler does not register twice
  expect(pressBack()).toBe(false);
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});
