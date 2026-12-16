import { t } from '@/i18n';
import type { FileServer } from '@/server/types';

import { TargetError, type Availability, type TargetDevice, type TargetProvider, type TargetSession } from '../types';
import { BrowserLink } from './link';
import { busyPage, tvPage, type PageTexts } from './page';
import { BrowserSession } from './session';

const texts = (): PageTexts => ({
  ready: t('casting:tvPage.ready'), start: t('casting:tvPage.start'), pressOk: t('casting:tvPage.pressOk'), ended: t('casting:tvPage.ended'),
  busy: t('casting:tvPage.busy'), busyNote: t('casting:tvPage.busyNote'),
});

/** The one "device" of this kind: S-11 passes it to `cast().connect([browserDevice])`. */
export const browserDevice: TargetDevice = { id: 'browser', kind: 'browser', name: 'Web browser' };

/**
 * "Use a web browser" (product.md S-11). There is nothing to find: `connect` opens the page's address at once (read it
 * from `link`) and waits until somebody has typed it on the TV. That takes minutes, so only `signal` ends the wait.
 */
export class BrowserProvider implements TargetProvider {
  readonly kind = 'browser';
  readonly connectTimeoutMs = null;
  readonly link = new BrowserLink();

  constructor(private readonly server: () => FileServer) {}

  /** Whether there is Wi-Fi, the server says when it starts. */
  async availability(): Promise<Availability> {
    return 'ready';
  }

  async discover(_onFound: (device: TargetDevice) => void, signal: AbortSignal): Promise<void> {
    if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
  }

  async connect(device: TargetDevice, signal: AbortSignal): Promise<TargetSession> {
    const server = this.server();
    await server.start();
    if (signal.aborted) throw new TargetError('unreachable', 'cancelled');
    const channel = server.openPage(tvPage(texts()), busyPage(texts()));
    this.link.open(channel.url);
    const session = new BrowserSession({ ...browserDevice, name: device.name }, channel, this.link);
    const cancel = () => void session.end();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await session.ready;
      return session;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
}
