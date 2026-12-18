import { popularApps, sortedApps } from '../apps';
import { BaseConnection, CHANNEL_KEYS, inLine, keySet, NUMBER_KEYS, xmlTag, xmlText } from '../shared';
import { REMOTE_KEYS, RemoteError, type RemoteApp, type RemoteConnection, type RemoteDevice, type RemoteFeatures, type RemoteKey, type SendTextResult } from '../types';
import { readInfo, type Ecp } from './ecp';

/** Names from Roku's page. `menu` = the * key. There are no number keys. */
const KEYS: Partial<Record<RemoteKey, string>> = {
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', ok: 'Select', back: 'Back', home: 'Home', menu: 'Info',
  volumeUp: 'VolumeUp', volumeDown: 'VolumeDown', mute: 'VolumeMute', channelUp: 'ChannelUp', channelDown: 'ChannelDown',
  rewind: 'Rev', playPause: 'Play', fastForward: 'Fwd',
};
/** On every Roku: when one of these is refused it is the setting, whatever number the answer has. */
const ALWAYS = /^(Up|Down|Left|Right|Select|Back|Home|Info|Rev|Play|Fwd)$/;
/**
 * There is no open link to watch, so it is asked now and then whether it is still there: two misses in a row, each up
 * to 3 s, end it. Every 15 s it said "Connected" for ~44 s after the TV went (Q3c-02); now ≤ 13 s, like the others.
 */
export const LOOK_EVERY_MS = 5000;

/** Roku's page: volume and power on "some devices, such as Roku TVs", channels on Roku TVs. */
function keysOf(info: string): ReadonlySet<RemoteKey> {
  const says = (name: string) => xmlTag(info, name) === 'true';
  const tv = says('is-tv');
  const without: RemoteKey[] = [...NUMBER_KEYS];
  if (!tv) without.push(...CHANNEL_KEYS);
  if (!tv && !says('supports-tv-power-control')) without.push('power');
  if (!tv && !says('supports-audio-volume-control')) without.push('volumeUp', 'volumeDown', 'mute');
  return keySet(REMOTE_KEYS, without);
}
const appsOf = (xml: string): RemoteApp[] =>
  [...xml.matchAll(/<app\s[^>]*?\bid="([^"]+)"[^>]*>([^<]*)<\/app>/g)].map((m) => ({ id: xmlText(m[1]!), name: xmlText(m[2]!) })).filter((a) => a.name);

export class RokuConnection extends BaseConnection implements RemoteConnection {
  readonly features: RemoteFeatures;
  /** Two requests at a time arrive in any order: typed characters would be mixed up. */
  private readonly line = inLine();
  private readonly apps: RemoteApp[];
  private readonly watch: ReturnType<typeof setInterval>;
  private missed = 0;

  constructor(
    device: RemoteDevice,
    private readonly ask: Ecp,
    info: string,
    apps: string,
  ) {
    super(device);
    this.apps = appsOf(apps);
    this.features = { keys: keysOf(info), text: 'blind', apps: this.apps.length ? 'list' : 'popular' };
    this.watch = setInterval(() => {
      readInfo(this.ask).then(
        () => (this.missed = 0),
        () => ++this.missed >= 2 && this.drop(),
      );
    }, LOOK_EVERY_MS);
  }

  press(key: RemoteKey): Promise<void> {
    return this.line(async () => {
      this.mustBeOpen();
      if (key !== 'power') return this.send(KEYS[key] ?? '');
      // Roku's page has "PowerOff" only; "PowerOn" is what other projects send to a Roku TV that is in standby.
      const info = await this.reach(() => readInfo(this.ask));
      await this.send(xmlTag(info ?? '', 'power-mode') === 'PowerOn' ? 'PowerOff' : 'PowerOn');
    });
  }
  /** One request for each character. It does not say whether a text box is open. */
  sendText(value: string): Promise<SendTextResult> {
    return this.line(async () => {
      this.mustBeOpen();
      for (const c of value.normalize('NFC')) if (!/\p{Cc}/u.test(c)) await this.send(`Lit_${encodeURIComponent(c)}`);
      return 'unknown' as const;
    });
  }
  deleteChar(): Promise<void> {
    return this.line(() => this.send('Backspace'));
  }
  enter(): Promise<void> {
    return this.line(() => this.send('Enter'));
  }
  async listApps(): Promise<RemoteApp[]> {
    return this.apps.length ? sortedApps(this.apps) : popularApps('roku');
  }
  openApp(app: RemoteApp): Promise<boolean> {
    return this.line(async () => {
      this.mustBeOpen();
      const { status } = await this.reach(() => this.ask('POST', `launch/${encodeURIComponent(app.id)}`));
      return status >= 200 && status < 300;
    });
  }

  private async send(name: string): Promise<void> {
    this.mustBeOpen();
    if (!name) throw new RemoteError('unknown', 'no such key');
    const { status } = await this.reach(() => this.ask('POST', `keypress/${name}`));
    if (status >= 200 && status < 300) return;
    // Roku: a key that fails while a question is answered = the setting. The number differs from device to device.
    await this.reach(() => readInfo(this.ask));
    const setting = status === 401 || status === 403 || (status < 500 && ALWAYS.test(name));
    throw new RemoteError(setting ? 'blocked' : 'unknown', `status ${status}`);
  }
  private async reach<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      this.drop();
      throw e;
    }
  }
  protected hangUp(): void {
    clearInterval(this.watch);
  }
}
