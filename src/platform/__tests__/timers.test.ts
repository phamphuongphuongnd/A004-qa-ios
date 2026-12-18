import { clearInterval, clearTimeout, setInterval, setNativeTimers, setTimeout, type NativeTimers } from '../timers';

/** The module of the phone, by hand: `fire(id)` is its Handler running out. */
function fakeNative() {
  const set = new Map<number, number>();
  const cleared: number[] = [];
  let listener: ((e: { id: number }) => void) | null = null;
  const native: NativeTimers = {
    setTimer: (id, ms) => void set.set(id, ms),
    clearTimer: (id) => void (cleared.push(id), set.delete(id)),
    addListener: (_e, l) => ((listener = l), { remove: () => (listener = null) }),
  };
  const fire = (id: number) => {
    set.delete(id);
    listener?.({ id });
  };
  /** Id of the timer set last. */
  const last = () => [...set.keys()].at(-1)!;
  return { native, set, cleared, fire, last, listening: () => listener !== null };
}

afterEach(() => setNativeTimers(null));

it('with the module: one native timer per setTimeout, its event runs the function once', () => {
  const n = fakeNative();
  setNativeTimers(n.native);
  const fn = jest.fn();
  setTimeout(fn, 5000);
  const id = n.last();
  expect([...n.set.values()]).toEqual([5000]);
  n.fire(id);
  n.fire(id); // a late second event
  expect(fn).toHaveBeenCalledTimes(1);
});

it('clear: any number of times, also after it fired; nothing runs after it', () => {
  const n = fakeNative();
  setNativeTimers(n.native);
  const fn = jest.fn();
  const h = setTimeout(fn, 100);
  const id = n.last();
  clearTimeout(h);
  clearTimeout(h);
  n.fire(id); // the Handler ran out just before it was removed
  expect([fn.mock.calls.length, n.cleared]).toEqual([0, [id]]);
  const later = setTimeout(fn, 100);
  n.fire(n.last());
  clearTimeout(later);
  clearTimeout(undefined);
  expect([fn.mock.calls.length, n.cleared]).toEqual([1, [id]]);
});

it('setInterval: again and again until cleared, never two at once', () => {
  const n = fakeNative();
  setNativeTimers(n.native);
  const fn = jest.fn();
  const h = setInterval(fn, 1000);
  for (let i = 0; i < 3; i++) n.fire(n.last());
  expect([fn.mock.calls.length, n.set.size]).toEqual([3, 1]);
  clearInterval(h);
  expect(n.set.size).toBe(0);
});

it('without the module, or a build without the timers: the timers of JS', () => {
  jest.useFakeTimers();
  try {
    const fn = jest.fn();
    setNativeTimers({ ...fakeNative().native, setTimer: undefined } as unknown as NativeTimers);
    setTimeout(fn, 100);
    jest.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it('switched off: what waits is cleared on the phone and never runs', () => {
  const n = fakeNative();
  setNativeTimers(n.native);
  const fn = jest.fn();
  setTimeout(fn, 100);
  const id = n.last();
  setNativeTimers(null);
  n.fire(id);
  expect([fn.mock.calls.length, n.cleared, n.listening()]).toEqual([0, [id], false]);
});
