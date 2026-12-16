import { CASTING_TASK, createPlaybackHost } from '../host';
import type { NativeNowPlaying, NativePlayback } from '../native';
import type { MediaCommand, NowPlayingInfo } from '../types';

const info: NowPlayingInfo = {
  title: 'Family film 2025', tvName: 'Living Room TV', playing: true, positionMs: 763_000.4, durationMs: 2_885_000, canSeek: true,
  hasPrevious: true, hasNext: false,
};

function setup(started: boolean | Error = true) {
  const listeners: Record<string, (e: never) => void> = {};
  const native = {
    start: jest.fn(async (_info: NativeNowPlaying, _labels: Record<string, string>) => {
      if (started instanceof Error) throw started;
      return started;
    }),
    update: jest.fn(async (_info: NativeNowPlaying) => {}),
    stop: jest.fn(async () => {}),
    setVolumeKeys: jest.fn((_on: boolean) => {}),
    addListener: (event: string, listener: (e: never) => void) => {
      listeners[event] = listener;
      return { remove() {} };
    },
  };
  const tasks = new Map<string, () => Promise<void>>();
  const onError = jest.fn();
  const host = createPlaybackHost({ native: native as unknown as NativePlayback, registerTask: (name, task) => void tasks.set(name, task), onError });
  const emit = (event: string, body: object) => listeners[event](body as never);
  return { host, native, tasks, onError, emit };
}

describe('notification', () => {
  it('sends the texts of the mockup and whole milliseconds', async () => {
    const { host, native } = setup();
    await host.start(info);
    const [sent, labels] = native.start.mock.calls[0];
    expect(sent).toMatchObject({ title: 'Family film 2025', subtitle: 'Casting to Living Room TV', positionMs: 763_000, durationMs: 2_885_000, hasNext: false });
    expect(labels).toMatchObject({ previous: 'Previous', pause: 'Pause', next: 'Next', stop: 'Stop casting' });
  });

  it('the iPhone screen may go off only with AirPlay', async () => {
    const { host, native } = setup();
    await host.start({ ...info, targetKind: 'airplay' });
    host.update({ ...info, targetKind: 'cast' });
    expect(native.start.mock.calls[0][0].keepAwake).toBe(false);
    expect(native.update.mock.calls[0][0].keepAwake).toBe(true);
  });

  it('updates only while casting', async () => {
    const { host, native } = setup();
    host.update(info);
    expect(native.update).not.toHaveBeenCalled();
    await host.start(info);
    host.update({ ...info, playing: false });
    expect(native.update).toHaveBeenCalledWith(expect.objectContaining({ playing: false }));
    await host.stop();
    host.update(info);
    expect(native.update).toHaveBeenCalledTimes(1);
  });

  it('refused in the background: casting goes on, the log knows', async () => {
    const { host, onError } = setup(false);
    await expect(host.start(info)).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith('notification', expect.any(Error));
  });

  it('a failing update is no unhandled rejection', async () => {
    const { host, native, onError } = setup();
    await host.start(info);
    native.update.mockRejectedValueOnce(new Error('boom'));
    host.update(info);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith('notification', expect.objectContaining({ message: 'boom' }));
  });
});

describe('commands from the notification and the lock screen', () => {
  it.each<[object, MediaCommand]>([
    [{ type: 'play', positionMs: null }, { type: 'play' }],
    [{ type: 'pause' }, { type: 'pause' }],
    [{ type: 'next' }, { type: 'next' }],
    [{ type: 'previous' }, { type: 'previous' }],
    [{ type: 'stop' }, { type: 'stop' }],
    [{ type: 'seek', positionMs: 0 }, { type: 'seek', positionMs: 0 }],
  ])('%j', (event, command) => {
    const { host, emit } = setup();
    const got: MediaCommand[] = [];
    const off = host.onCommand((c) => got.push(c));
    emit('onCommand', event);
    expect(got).toEqual([command]);
    off();
    emit('onCommand', event);
    expect(got).toHaveLength(1);
  });

  it('ignores what it does not know', () => {
    const { host, emit } = setup();
    const listener = jest.fn();
    host.onCommand(listener);
    emit('onCommand', { type: 'seek', positionMs: null });
    emit('onCommand', { type: 'rewind' });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('volume keys', () => {
  it('are taken only while somebody wants them', () => {
    const { host, native, emit } = setup();
    const a = jest.fn();
    const b = jest.fn();
    expect(native.setVolumeKeys).not.toHaveBeenCalled();
    const offA = host.captureVolumeKeys(a);
    const offB = host.captureVolumeKeys(b);
    expect(native.setVolumeKeys.mock.calls).toEqual([[true]]);
    emit('onVolumeKey', { step: 1 });
    emit('onVolumeKey', { step: -1 });
    expect(a.mock.calls).toEqual([[1], [-1]]);
    offA();
    offA();
    emit('onVolumeKey', { step: 1 });
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(3);
    expect(native.setVolumeKeys).toHaveBeenCalledTimes(1);
    offB();
    expect(native.setVolumeKeys.mock.calls).toEqual([[true], [false]]);
  });
});

describe('the task that keeps JS timers running', () => {
  const settled = async (p: Promise<void>) => {
    let done = false;
    void p.then(() => (done = true));
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return done;
  };

  it('lasts as long as casting does', async () => {
    const { host, tasks } = setup();
    await host.start(info);
    const task = tasks.get(CASTING_TASK)!();
    expect(await settled(task)).toBe(false);
    await host.stop();
    expect(await settled(task)).toBe(true);
  });

  it('ends at once when casting was stopped before it began', async () => {
    const { host, tasks } = setup();
    await host.start(info);
    await host.stop();
    expect(await settled(tasks.get(CASTING_TASK)!())).toBe(true);
  });

  it('a second session has its own', async () => {
    const { host, tasks } = setup();
    await host.start(info);
    const first = tasks.get(CASTING_TASK)!();
    await host.stop();
    await host.start(info);
    const second = tasks.get(CASTING_TASK)!();
    expect(await settled(first)).toBe(true);
    expect(await settled(second)).toBe(false);
  });
});
