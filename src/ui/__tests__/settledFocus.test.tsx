import { act } from 'react';

import { useSettledFocus } from '../Stage';
import { draw } from '../testing';

let mockFocused = true;
jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

let seen: boolean[] = [];
function Probe() {
  seen.push(useSettledFocus(350, 200, 80));
  return null;
}
const last = () => seen.at(-1);

beforeEach(() => {
  jest.useFakeTimers();
  seen = [];
  mockFocused = true;
});
afterEach(() => jest.useRealTimers());

it('the icons of the bars wait until the other screen is there: long for one that comes up from below, short for a page over it', async () => {
  const d = await draw(<Probe />);
  expect(last()).toBe(false); // sliding in
  await act(async () => void (await jest.advanceTimersByTimeAsync(349)));
  expect(last()).toBe(false);
  await act(async () => void (await jest.advanceTimersByTimeAsync(2)));
  expect(last()).toBe(true);
  mockFocused = false; // the queue starts to appear over it
  await d.update(<Probe />);
  expect(last()).toBe(true); // still the screen at the top of the phone
  await act(async () => void (await jest.advanceTimersByTimeAsync(201)));
  expect(last()).toBe(false);
  mockFocused = true; // the queue goes away
  await d.update(<Probe />);
  await act(async () => void (await jest.advanceTimersByTimeAsync(81)));
  expect(last()).toBe(true);
  await d.unmount();
});

it('back and forth at once: nothing flickers', async () => {
  const d = await draw(<Probe />);
  await act(async () => void (await jest.advanceTimersByTimeAsync(400)));
  mockFocused = false;
  await d.update(<Probe />);
  await act(async () => void (await jest.advanceTimersByTimeAsync(40)));
  mockFocused = true; // pulled back at once
  await d.update(<Probe />);
  await act(async () => void (await jest.advanceTimersByTimeAsync(1000)));
  expect(last()).toBe(true);
  await d.unmount();
});
