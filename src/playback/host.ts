/** `PlaybackHost` (types.ts) on top of modules/tvbeam-playback: texts, and who listens. */
import { t } from '@/i18n';

import type { NativePlayback } from './native';
import type { MediaCommand, NowPlayingInfo, PlaybackHost } from './types';

/** Name of the headless task the Android service starts (Casting.kt). */
export const CASTING_TASK = 'TvbeamCasting';

const label = (name: 'channel' | 'previous' | 'play' | 'pause' | 'next' | 'stop') => t(`casting:notification.${name}`);
const labels = () => ({
  channel: label('channel'), previous: label('previous'), play: label('play'), pause: label('pause'), next: label('next'), stop: label('stop'),
});

export interface HostDeps {
  native: NativePlayback;
  /** AppRegistry.registerHeadlessTask: React Native stops JS timers in the background unless such a task runs. */
  registerTask(name: string, task: () => Promise<void>): void;
  /** Nothing here ever stops casting; it only ends up in the log. */
  onError?(where: string, error: unknown): void;
}

function toCommand(e: { type: string; positionMs?: number | null }): MediaCommand | null {
  switch (e.type) {
    case 'play':
    case 'pause':
    case 'next':
    case 'previous':
    case 'stop':
      return { type: e.type };
    case 'seek':
      return typeof e.positionMs === 'number' ? { type: 'seek', positionMs: e.positionMs } : null;
    default:
      return null;
  }
}

export function createPlaybackHost({ native, registerTask, onError }: HostDeps): PlaybackHost {
  const commandListeners = new Set<(command: MediaCommand) => void>();
  const volumeListeners = new Set<(direction: 1 | -1) => void>();
  let on = false;
  let endTask: (() => void) | null = null;

  registerTask(
    CASTING_TASK,
    () =>
      new Promise<void>((resolve) => {
        // Started and stopped within a moment: do not keep the timers running for nobody.
        if (on) endTask = resolve;
        else resolve();
      }),
  );

  native.addListener('onCommand', (e) => {
    const command = toCommand(e);
    if (command) for (const listener of [...commandListeners]) listener(command);
  });
  native.addListener('onVolumeKey', ({ step }) => {
    for (const listener of [...volumeListeners]) listener(step > 0 ? 1 : -1);
  });

  const toNative = ({ title, tvName, targetKind, ...rest }: NowPlayingInfo) => ({
    ...rest,
    title,
    subtitle: t('casting:notification.castingTo', { tv: tvName }),
    positionMs: Math.max(0, Math.round(rest.positionMs)),
    keepAwake: targetKind !== 'airplay',
  });
  const report = (where: string) => (e: unknown) => onError?.(where, e);

  return {
    async start(info) {
      on = true;
      const running = await native.start(toNative(info), labels());
      // Not an error for the caller: casting goes on, and the module tries again as soon as the app is opened.
      if (!running && on) onError?.('notification', new Error('refused in the background'));
    },
    update(info) {
      if (on) native.update(toNative(info)).catch(report('notification'));
    },
    async stop() {
      on = false;
      endTask?.();
      endTask = null;
      await native.stop();
    },
    onCommand(listener) {
      commandListeners.add(listener);
      return () => void commandListeners.delete(listener);
    },
    captureVolumeKeys(onStep) {
      // A wrapper, so that the same function can be used twice.
      const mine = (d: 1 | -1) => onStep(d);
      volumeListeners.add(mine);
      if (volumeListeners.size === 1) native.setVolumeKeys(true);
      return () => {
        if (volumeListeners.delete(mine) && volumeListeners.size === 0) native.setVolumeKeys(false);
      };
    },
    lastExit() {
      try {
        return native.lastExit?.() ?? null;
      } catch (e) {
        report('lastExit')(e);
        return null;
      }
    },
  };
}
