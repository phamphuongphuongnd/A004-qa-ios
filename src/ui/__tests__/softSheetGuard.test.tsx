import { act, useEffect } from 'react';
import { BackHandler } from 'react-native';
import { createRoot } from 'test-renderer';

import { useSoftSheetGuard, type SoftSheetGuardOptions } from '../softSheetGuard';

/**
 * A009 B-45, second fix. Android's native formSheet closes on a swipe / scrim tap whatever `usePreventRemove` says (the
 * emulator test of 86374a0: red "removed natively…" error, sheet gone, Keep editing showed nothing). The soft guard
 * prevents nothing: it asks for Cancel / BACK, and tells the screen when a sheet with changes went away on its own.
 */
let api: ReturnType<typeof useSoftSheetGuard> | null = null;
/** What a dialog would get. */
const dialog = {
  get visible() {
    return api!.asking;
  },
  onKeep: () => api!.keep(),
  onDiscard: () => api!.discard(),
};
function Probe(props: SoftSheetGuardOptions) {
  const g = useSoftSheetGuard(props);
  useEffect(() => {
    api = g;
  });
  return null;
}

let backHandlers: (() => boolean)[] = [];
beforeEach(() => {
  api = null;
  backHandlers = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
    backHandlers.push(handler as () => boolean);
    return { remove: () => (backHandlers = backHandlers.filter((h) => h !== handler)) };
  });
});
afterEach(() => jest.restoreAllMocks());

const base = (over: Partial<SoftSheetGuardOptions> = {}): SoftSheetGuardOptions => ({
  enabled: true,
  dirty: false,
  released: false,
  close: jest.fn(),
  onLost: jest.fn(),
  ...over,
});

async function mount(props: SoftSheetGuardOptions) {
  const root = createRoot();
  await act(async () => root.render(<Probe {...props} />));
  return {
    root,
    update: (next: SoftSheetGuardOptions) => act(async () => root.render(<Probe {...next} />)),
    unmount: () => act(async () => root.unmount()),
  };
}

describe('useSoftSheetGuard (B-45, Android sheet)', () => {
  it('a sheet that goes away with unsaved changes (swipe / tap outside) reports them once', async () => {
    const p = base({ dirty: true });
    const m = await mount(p);
    await m.unmount();
    expect(p.onLost).toHaveBeenCalledTimes(1);
  });

  it('nothing to report when the form is clean, saved / deleted (released) or the changes were discarded', async () => {
    const clean = base();
    await (await mount(clean)).unmount();
    expect(clean.onLost).not.toHaveBeenCalled();

    const saved = base({ dirty: true, released: true });
    await (await mount(saved)).unmount();
    expect(saved.onLost).not.toHaveBeenCalled();

    const p = base({ dirty: true });
    const m = await mount(p);
    await act(async () => api!.requestClose());
    await act(async () => dialog.onDiscard());
    await m.unmount();
    expect(p.close).toHaveBeenCalledTimes(1);
    expect(p.onLost).not.toHaveBeenCalled();
  });

  it('Cancel on a dirty form asks first: Keep editing stays, Discard closes', async () => {
    const p = base({ dirty: true });
    const m = await mount(p);
    await act(async () => api!.requestClose());
    expect(dialog.visible).toBe(true);
    expect(p.close).not.toHaveBeenCalled();
    await act(async () => dialog.onKeep());
    expect(dialog.visible).toBe(false);
    expect(p.close).not.toHaveBeenCalled();
    await act(async () => api!.requestClose());
    await act(async () => dialog.onDiscard());
    expect(p.close).toHaveBeenCalledTimes(1);
    await m.unmount();
  });

  it('Cancel on a clean form closes at once', async () => {
    const p = base();
    const m = await mount(p);
    await act(async () => api!.requestClose());
    expect(p.close).toHaveBeenCalledTimes(1);
    expect(dialog.visible).toBe(false);
    await m.unmount();
  });

  it('system BACK is taken over only while there are unsaved changes, and asks', async () => {
    const m = await mount(base());
    expect(backHandlers).toHaveLength(0);
    await m.update(base({ dirty: true }));
    expect(backHandlers).toHaveLength(1);
    let handled = false;
    await act(async () => {
      handled = backHandlers[0]();
    });
    expect(handled).toBe(true);
    expect(dialog.visible).toBe(true);
    await m.update(base({ dirty: true, released: true }));
    expect(backHandlers).toHaveLength(0);
    await m.unmount();
  });

  it('disabled (iOS) is inert', async () => {
    const p = base({ enabled: false, dirty: true });
    const m = await mount(p);
    expect(backHandlers).toHaveLength(0);
    await act(async () => api!.requestClose());
    expect(p.close).toHaveBeenCalledTimes(1);
    await m.unmount();
    expect(p.onLost).not.toHaveBeenCalled();
  });
});
