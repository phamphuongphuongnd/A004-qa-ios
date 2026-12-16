/** The sheet over a screen: closing, the order "gone, then the next window", unsaved changes, messages. */
import 'react-native-gesture-handler/jestSetup';

import { act } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';

import { useCloseSheet, useSheet, SheetWindow } from '../sheetWindow';
import { byLabel, draw, tap } from '../testing';

/** The plainest sheet. */
function Look({ action }: { action?: () => void }) {
  const s = useSheet();
  const close = useCloseSheet();
  return (
    <View>
      {s.handle}
      <Pressable accessibilityLabel="Close" onPress={s.close} />
      <Pressable accessibilityLabel="Rename" onPress={() => close(action)} />
    </View>
  );
}
function Question() {
  const s = useSheet();
  return (
    <View>
      <Pressable accessibilityLabel="Keep editing" onPress={s.keep} />
      <Pressable accessibilityLabel="Discard" onPress={s.discard} />
    </View>
  );
}
const sheet = (p: { visible?: boolean; dirty?: boolean; onClose?: () => void; action?: () => void }) => (
  <SheetWindow visible={p.visible ?? true} dirty={p.dirty} onClose={p.onClose ?? (() => undefined)} handle={<Text>=</Text>} question={<Question />}>
    <Look action={p.action} />
  </SheetWindow>
);

beforeEach(() => {
  // Animations end at once.
  const now = (value: Animated.Value, to: number) => ({ start: (done?: (r: { finished: boolean }) => void) => { value.setValue(to); done?.({ finished: true }); }, stop: () => undefined, reset: () => undefined });
  jest.spyOn(Animated, 'timing').mockImplementation(((v: Animated.Value, c: { toValue: number }) => now(v, c.toValue)) as never);
  jest.spyOn(Animated, 'spring').mockImplementation(((v: Animated.Value, c: { toValue: number }) => now(v, c.toValue)) as never);
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('draws nothing before it is opened', async () => {
  const d = await draw(sheet({ visible: false }));
  expect(byLabel(d.all(), 'Close')).toBeUndefined();
  await d.unmount();
});

it('is gone before the next thing opens: iPhone opens no window while another is leaving', async () => {
  const order: string[] = [];
  const d = await draw(sheet({ onClose: () => order.push('gone'), action: () => order.push('rename') }));
  await tap(byLabel(d.all(), 'Rename'));
  await act(async () => jest.advanceTimersByTime(700));
  expect(order).toEqual(['gone', 'rename']);
  await d.unmount();
});

it('✕ closes; with unsaved changes it asks first: Keep editing stays, Discard closes', async () => {
  const onClose = jest.fn();
  const d = await draw(sheet({ onClose }));
  await tap(byLabel(d.all(), 'Close'));
  expect(onClose).toHaveBeenCalledTimes(1);
  await d.update(sheet({ onClose, dirty: true }));
  await tap(byLabel(d.all(), 'Close'));
  expect(onClose).toHaveBeenCalledTimes(1);
  await tap(byLabel(d.all(), 'Keep editing'));
  expect(byLabel(d.all(), 'Discard')).toBeUndefined();
  await tap(byLabel(d.all(), 'Close'));
  await tap(byLabel(d.all(), 'Discard'));
  expect(onClose).toHaveBeenCalledTimes(2);
  await d.unmount();
});
