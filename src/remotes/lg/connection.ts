import { idsOf, popularApps, sortedApps } from '../apps';
import { LinkError, toRemoteError } from '../link/link';
import type { WsLink } from '../link/ws';
import { BaseConnection, CHANNEL_KEYS, KEY_LIMIT_MS, keySet, PLAY_KEYS, type RemoteDeps, type Secret } from '../shared';
import {
  REMOTE_KEYS, RemoteError, type RemoteApp, type RemoteConnection, type RemoteDevice, type RemoteFeatures, type RemoteKey, type SendTextResult,
} from '../types';
import { openWs, PLAIN, record, text, TLS } from './open';
import { SsapError, type Payload, type Ssap } from './ssap';

/** Names of the buttons on the D-pad socket. Connect SDK lists HOME, BACK, the arrows and 0–9; MENU is from other projects. */
const BUTTONS: Partial<Record<RemoteKey, string>> = {
  up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT', back: 'BACK', home: 'HOME', menu: 'MENU',
  num0: '0', num1: '1', num2: '2', num3: '3', num4: '4', num5: '5', num6: '6', num7: '7', num8: '8', num9: '9',
};
/** Answered by the TV: holding one of these goes at the TV's own pace. */
const REQUESTS: Partial<Record<RemoteKey, string>> = {
  volumeUp: 'audio/volumeUp', volumeDown: 'audio/volumeDown', channelUp: 'tv/channelUp', channelDown: 'tv/channelDown',
  rewind: 'media.controls/rewind', fastForward: 'media.controls/fastForward',
};

export class LgConnection extends BaseConnection implements RemoteConnection {
  features: RemoteFeatures = { keys: keySet(REMOTE_KEYS), text: 'blind', apps: 'popular' };
  private apps: RemoteApp[] | null = null;
  /** null = this TV does not say whether a text box is open. */
  private textBox: boolean | null = null;
  private off = false;
  private playing = true;
  private pad: Promise<WsLink> | null = null;
  private readonly gone = new AbortController();

  constructor(
    device: RemoteDevice,
    private readonly ssap: Ssap,
    private readonly deps: RemoteDeps,
    private readonly secret: Secret,
  ) {
    super(device);
    ssap.onEnd = () => this.drop();
  }

  /** What this TV has. Late answers still count: `refresh`. */
  async learn(): Promise<void> {
    const keyboard = new Promise<void>((resolve) =>
      this.ssap.subscribe(
        'com.webos.service.ime/registerRemoteKeyboard',
        (p) => {
          this.textBox = record(p.currentWidget).focus === true;
          if (this.features.text !== 'confirmed') this.grow({ text: 'confirmed' });
          resolve();
        },
        // Refused: text can still be sent, only without knowing where it lands.
        () => {
          this.textBox = null;
          this.grow({ text: 'blind' });
          resolve();
        },
      ),
    );
    const services = this.ssap
      .request('api/getServiceList')
      .then((p) => {
        const names = Array.isArray(p.services) ? p.services.map((s) => text(record(s).name)) : [];
        if (!names.length) return;
        const without = [...(names.includes('tv') ? [] : CHANNEL_KEYS), ...(names.includes('media.controls') ? [] : PLAY_KEYS)];
        this.grow({ keys: keySet(REMOTE_KEYS, without) });
      })
      .catch(() => {});
    this.ssap.subscribe(
      'com.webos.service.tvpower/power/getPowerState',
      (p) => (this.off = !!text(p.state) && !['Active', 'Screen Saver', 'Screen Off'].includes(text(p.state))),
      () => {},
    );
    void this.readApps();
    // Opened ahead, so the first arrow is as quick as the next ones.
    this.padSocket().catch(() => {});
    await Promise.all([keyboard, services]);
  }
  private grow(more: Partial<RemoteFeatures>): void {
    this.features = { ...this.features, ...more };
    this.refresh();
  }

  private async readApps(): Promise<void> {
    const list = async (uri: string, key: string) => {
      const p = await this.ssap.request(`com.webos.applicationManager/${uri}`, undefined, 5000);
      const all = Array.isArray(p[key]) ? (p[key] as unknown[]).map(record) : [];
      return all.filter((a) => a.visible !== false && text(a.id) && text(a.title)).map((a) => ({ id: text(a.id), name: text(a.title) }));
    };
    const apps = await list('listLaunchPoints', 'launchPoints')
      .catch(() => list('listApps', 'apps'))
      .catch(() => []);
    if (!apps.length) return;
    this.apps = sortedApps(apps);
    if (this.features.apps !== 'list') this.grow({ apps: 'list' });
  }

  private padSocket(): Promise<WsLink> {
    if (this.pad) return this.pad;
    const opening = (async () => {
      const p = await this.ssap.request('com.webos.service.networkinput/getPointerInputSocket');
      const path = /^wss?:\/\/[^/]+(\/\S+)$/.exec(text(p.socketPath))?.[1];
      if (!path) throw new LinkError('unreachable');
      // Its path only: same TV, same protection as the main connection, whatever address it names.
      const ws = await openWs(this.deps, { ip: this.device.ip, port: this.secret.tls ? TLS : PLAIN, path }, this.secret, this.gone.signal);
      ws.listen(
        () => {},
        () => (this.pad = null),
      );
      return ws;
    })();
    this.pad = opening;
    opening.catch(() => (this.pad = null));
    return opening;
  }
  private async button(message: string): Promise<void> {
    try {
      const ws = await this.padSocket();
      await ws.send(message);
      await ws.settled(KEY_LIMIT_MS);
    } catch (e) {
      throw e instanceof SsapError ? new RemoteError('unknown', e.message) : toRemoteError(e);
    }
  }
  private async ask(uri: string, payload?: Payload): Promise<Payload> {
    try {
      return await this.ssap.request(uri, payload);
    } catch (e) {
      // No answer in time: it was sent, the TV is slow.
      if (e instanceof SsapError && e.code === 0) return {};
      throw new RemoteError(this.ended ? 'unreachable' : 'unknown', (e as Error).message);
    }
  }

  async press(key: RemoteKey): Promise<void> {
    this.mustBeOpen();
    if (key === 'ok') return this.button('type:click\n\n');
    const name = BUTTONS[key];
    if (name) return this.button(`type:button\nname:${name}\n\n`);
    const uri = REQUESTS[key];
    if (uri) {
      await this.ask(uri);
    } else if (key === 'playPause') {
      await this.ask(this.playing ? 'media.controls/pause' : 'media.controls/play');
      this.playing = !this.playing;
    } else if (key === 'mute') {
      const p = await this.ask('audio/getVolume');
      const muted = p.muted ?? p.mute ?? record(p.volumeStatus).muteStatus;
      await this.ask('audio/setMute', { mute: muted !== true });
    } else if (key === 'power') {
      if (this.off && this.secret.macs?.length) await this.deps.wire.wake(this.secret.macs, this.device.ip);
      else await this.ask('system/turnOff');
    }
  }

  async sendText(value: string): Promise<SendTextResult> {
    this.mustBeOpen();
    if (this.textBox === false) return 'noTextBox';
    await this.ask('com.webos.service.ime/insertText', { text: value, replace: 0 });
    return this.textBox ? 'sent' : 'unknown';
  }
  async deleteChar(): Promise<void> {
    this.mustBeOpen();
    await this.ask('com.webos.service.ime/deleteCharacters', { count: 1 });
  }
  async enter(): Promise<void> {
    this.mustBeOpen();
    await this.ask('com.webos.service.ime/sendEnterKey');
  }

  async listApps(): Promise<RemoteApp[]> {
    this.mustBeOpen();
    if (!this.apps) await this.readApps();
    return this.apps ?? popularApps('lg');
  }
  async openApp(app: RemoteApp): Promise<boolean> {
    this.mustBeOpen();
    for (const id of this.apps ? [app.id] : idsOf('lg', app)) {
      try {
        await this.ssap.request('system.launcher/launch', { id }, 5000);
        return true;
      } catch (e) {
        if (this.ended) throw new RemoteError('unreachable');
        if (e instanceof SsapError && e.code === 0) return true;
      }
    }
    return false;
  }

  protected hangUp(): void {
    this.gone.abort();
    const pad = this.pad;
    this.pad = null;
    void pad?.then(
      (ws) => ws.close(),
      () => {},
    );
    this.ssap.close();
  }
}
