import { popularApps } from '../apps';
import { toRemoteError } from '../link/link';
import { BaseConnection, CHANNEL_KEYS, keySet } from '../shared';
import { REMOTE_KEYS, type RemoteApp, type RemoteConnection, type RemoteDevice, type RemoteFeatures, type RemoteKey, type SendTextResult } from '../types';
import { message, type Fields } from './protobuf';
import type { Session } from './session';

/** android.view.KeyEvent. */
const KEYS: Record<RemoteKey, number> = {
  power: 26, up: 19, down: 20, left: 21, right: 22, ok: 23, back: 4, home: 3, menu: 82, volumeUp: 24, volumeDown: 25, mute: 164,
  channelUp: 166, channelDown: 167, rewind: 89, playPause: 85, fastForward: 90,
  num0: 7, num1: 8, num2: 9, num3: 10, num4: 11, num5: 12, num6: 13, num7: 14, num8: 15, num9: 16,
};
const ENTER = 66;
const DELETE = 67;
/** Down and up in one message. */
const SHORT = 3;
/** Numbers of the messages inside RemoteMessage. */
const F = { configure: 1, setActive: 2, error: 3, ping: 8, pong: 9, key: 10, imeKey: 20, imeEdit: 21, imeShow: 22, start: 40, appLink: 90 } as const;
const FEATURE = { ping: 1, key: 2, ime: 4, power: 32, volume: 64, appLink: 512 } as const;
const OFFERED = FEATURE.ping | FEATURE.key | FEATURE.ime | FEATURE.power | FEATURE.volume | FEATURE.appLink;
/** The TV pings every 5 seconds. */
const LATE_MS = 7000;
const DEAD_MS = 16_000;

/**
 * Nothing in the protocol says whether there is a tuner. Makers of TV sets: channels and numbers are shown. A stick or a
 * box (Chromecast, SHIELD, onn…), or a name not listed: hidden, a missing button is better than a dead one.
 */
const TV_MAKERS = /sony|tcl|hisense|philips|tpv|sharp|panasonic|skyworth|toshiba|haier|changhong|vestel|xiaomi|coocaa|casper|asanzo|thomson|grundig/i;
const NOT_A_TV = /stick|box|chromecast|streamer|player|projector|dongle/i;

export class AndroidTvConnection extends BaseConnection implements RemoteConnection {
  features: RemoteFeatures = { keys: keySet(REMOTE_KEYS, CHANNEL_KEYS), text: 'blind', apps: 'popular' };
  private active = OFFERED;
  private settle: ((how: 'ready' | 'ended') => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Which text box of the TV the next text is for. */
  private ime = { counter: 0, field: 0 };

  constructor(
    device: RemoteDevice,
    private readonly session: Session,
  ) {
    super(device);
  }
  get fingerprint(): string | null {
    return this.session.link.fingerprint;
  }

  async ready(ms: number): Promise<'ready' | 'ended' | 'late'> {
    let late: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<'ready' | 'ended' | 'late'>((resolve) => {
      this.settle = resolve;
      late = setTimeout(() => resolve('late'), ms);
    });
    this.session.start(
      (m) => this.hear(m),
      () => {
        this.settle?.('ended');
        this.drop();
      },
    );
    const how = await answer;
    clearTimeout(late);
    this.settle = null;
    if (how === 'ready' && !this.ended) {
      this.timer = setInterval(() => {
        if (Date.now() - this.session.lastHeard > DEAD_MS) this.drop();
      }, 2000);
    }
    return how;
  }

  private hear(m: Fields): void {
    if (m.has(F.ping)) {
      this.reply(message([F.pong, message([1, m.sub(F.ping).int(1)])]));
    } else if (m.has(F.configure)) {
      const c = m.sub(F.configure);
      const info = c.sub(2);
      // A TV that lists nothing is tried with everything.
      this.active = c.int(1) ? c.int(1) & OFFERED : OFFERED;
      const isTv = TV_MAKERS.test(info.text(2)) && !NOT_A_TV.test(info.text(1));
      this.features = {
        keys: keySet(REMOTE_KEYS, isTv ? [] : CHANNEL_KEYS),
        text: this.active & FEATURE.ime ? 'blind' : 'none',
        apps: this.active & FEATURE.appLink ? 'popular' : 'none',
      };
      this.reply(message([F.configure, message([1, this.active], [2, message([3, 1], [4, '1'], [5, 'atvremote'], [6, '1.0.0'])])]));
    } else if (m.has(F.setActive)) {
      this.reply(message([F.setActive, message([1, this.active])]));
    } else if (m.has(F.start)) {
      this.settle?.('ready');
    } else if (m.has(F.imeKey)) {
      const k = m.sub(F.imeKey);
      this.ime = { counter: k.sub(1).int(1), field: k.sub(2).int(1) };
    } else if (m.has(F.imeShow)) {
      this.ime.field = m.sub(F.imeShow).sub(2).int(1);
    } else if (m.has(F.imeEdit)) {
      const e = m.sub(F.imeEdit);
      this.ime = { counter: e.int(1) || this.ime.counter, field: e.int(2) || this.ime.field };
    }
  }
  private reply(body: Uint8Array): void {
    this.session.send(body).catch(() => {});
  }

  private async send(body: Uint8Array): Promise<void> {
    this.mustBeOpen();
    // The protocol has no receipt. A TV that missed its own ping is busy: wait for a sign of life before adding more.
    if (Date.now() - this.session.lastHeard > LATE_MS) await this.session.inbox.next(() => true, 1500);
    try {
      await this.session.send(body);
    } catch (e) {
      throw toRemoteError(e);
    }
  }
  private key(code: number): Promise<void> {
    return this.send(message([F.key, message([1, code], [2, SHORT])]));
  }

  press(key: RemoteKey): Promise<void> {
    return this.key(KEYS[key]);
  }
  async sendText(value: string): Promise<SendTextResult> {
    // The cursor goes behind the new text; counted as Java does (UTF-16), like `length` here.
    const edit = message([1, 1], [2, message([1, value.length], [2, value.length], [3, value])]);
    await this.send(message([F.imeEdit, message([1, this.ime.counter], [2, this.ime.field], [3, edit])]));
    return 'unknown';
  }
  deleteChar(): Promise<void> {
    return this.key(DELETE);
  }
  enter(): Promise<void> {
    return this.key(ENTER);
  }
  async listApps(): Promise<RemoteApp[]> {
    return popularApps('androidtv');
  }
  async openApp(app: RemoteApp): Promise<boolean> {
    const refused = this.session.inbox.next((m) => m.has(F.error), 1200);
    await this.send(message([F.appLink, message([1, app.id])]));
    // Silence is no proof that it opened; only a clear "no" counts as a failure.
    return (await refused) === null;
  }

  protected hangUp(): void {
    if (this.timer) clearInterval(this.timer);
    this.session.close();
  }
}
