import { toRemoteError } from '../link/link';
import { BaseConnection, CHANNEL_KEYS, inLine, keySet, pause } from '../shared';
import { REMOTE_KEYS, RemoteError, type RemoteApp, type RemoteConnection, type RemoteDevice, type RemoteFeatures, type RemoteKey, type SendTextResult } from '../types';
import { isIdle, type FireTvApi } from './api';

const ARROWS: Partial<Record<RemoteKey, string>> = { up: 'dpad_up', down: 'dpad_down', left: 'dpad_left', right: 'dpad_right' };
/** One request each; the TV makes the press itself. */
const SIMPLE: Partial<Record<RemoteKey, string>> = {
  back: 'back', home: 'home', menu: 'menu', volumeUp: 'volume_up', volumeDown: 'volume_down', mute: 'mute',
};
/** How long a press lasts, measured on real ones: 220 ms moves one place, a second runs away. */
const PRESS_MS = 220;
/** The same arrow again this soon = held, or tapped quickly. */
const AGAIN_MS = 500;

/** What `GET FireTV` says. Only a clear "no" hides a button; null = not readable. */
export function readNoVolume(body: string): boolean | null {
  try {
    const c = JSON.parse(body) as Record<string, unknown>;
    return c.isVolumeControlsSupported === false || (c.isVolumeControlsSupported === undefined && c.volumeCapabilityLevelOfSupport === 'NotSupported');
  } catch {
    return null;
  }
}

/**
 * No open link to watch: an idle TV closes its service and opens it again when woken, which the next key does. So this
 * one is "connected" until a key cannot reach the TV even so.
 */
export class FireTvConnection extends BaseConnection implements RemoteConnection {
  features: RemoteFeatures;
  private readonly line = inLine();
  private last = { action: '', start: 0, end: 0 };
  /** Put to sleep from here. The TV does not tell. */
  private asleep = false;

  /** `asked` false = the TV was idle, `noVolume` is what it said last time; `stuck` = it could not be woken. */
  constructor(
    device: RemoteDevice,
    private readonly api: FireTvApi,
    private readonly macs: string[],
    private known: { noVolume: boolean; asked: boolean },
    private readonly tell: { noVolume(no: boolean): void; stuck(): void },
  ) {
    super(device);
    this.features = this.make();
  }
  private make(): RemoteFeatures {
    return {
      keys: keySet(REMOTE_KEYS, [...CHANNEL_KEYS, ...(this.known.noVolume ? (['volumeUp', 'volumeDown', 'mute'] as const) : [])]),
      text: 'none',
      apps: 'none',
    };
  }

  press(key: RemoteKey): Promise<void> {
    return this.line(async () => {
      this.mustBeOpen();
      try {
        await (key === 'power' ? this.power() : this.act(key));
      } catch (e) {
        const error = toRemoteError(e);
        if (error.code === 'unreachable' && !this.ended) this.tell.stuck();
        // Not paired any more: connecting again finds that out, and says so.
        if (error.code === 'unreachable' || error.code === 'notPaired') this.drop();
        throw error;
      }
      if (!this.known.asked) await this.learn();
    });
  }

  private async act(key: RemoteKey): Promise<void> {
    const arrow = ARROWS[key];
    const simple = SIMPLE[key];
    if (arrow) await this.awake(() => this.arrow(arrow));
    else if (key === 'ok') await this.awake(() => this.downUp('select'));
    else if (simple) await this.awake(() => this.ask(`FireTV?action=${simple}`));
    else if (key === 'playPause') await this.awake(() => this.ask('media?action=play'));
    else if (key === 'rewind' || key === 'fastForward') {
      // As Amazon's app sends it. The TV runs on until "play", faster with each press: so it must not repeat while held.
      const body = { direction: key === 'rewind' ? 'back' : 'forward', durationInSeconds: '10', speed: '1' };
      await this.awake(() => this.ask('media?action=scan', body));
    } else throw new RemoteError('unknown', 'no such key');
    this.asleep = false;
  }
  /** "sleep" turns the picture off, the service goes on. Waking it: the wake call, then Home. */
  private async power(): Promise<void> {
    if (this.asleep) {
      await this.api.rouse(this.macs);
      await this.ask('FireTV?action=home');
      this.asleep = false;
      return;
    }
    try {
      await this.ask('FireTV?action=sleep');
      this.asleep = true;
    } catch (e) {
      // Idle already: then the button was meant to turn it on.
      if (!isIdle(e) || this.ended) throw e;
      await this.api.rouse(this.macs);
    }
  }

  /** An idle TV is woken, and gets the key after all. */
  private async awake(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (e) {
      if (!isIdle(e) || this.ended) throw e;
      await this.api.rouse(this.macs);
      this.mustBeOpen();
      await work();
    }
  }
  private async arrow(action: string): Promise<void> {
    const from = Date.now();
    if (this.last.action === action && from - this.last.end < AGAIN_MS) {
      // One request without a body is one whole press: nothing stays held if the phone disappears, as after a lone keyDown
      // (it repeats for ever). Not faster than Amazon's own app was seen to send: a TV is said to lock itself on bursts.
      await pause(this.last.start + PRESS_MS - from);
      this.mustBeOpen();
      const start = Date.now();
      await this.ask(`FireTV?action=${action}`);
      this.last = { action, start, end: Date.now() };
    } else {
      await this.downUp(action);
      this.last = { action, start: from, end: Date.now() };
    }
  }
  private async downUp(action: string): Promise<void> {
    const path = `FireTV?action=${action}`;
    await this.ask(path, { keyActionType: 'keyDown' });
    await pause(PRESS_MS);
    // The TV repeats the key until this arrives: it goes out even when the screen has closed meanwhile, and twice if need be.
    const up = () => this.ask(path, { keyActionType: 'keyUp' });
    await up().catch(up);
  }
  private async ask(path: string, body?: object): Promise<void> {
    const { status } = await this.api.ask('POST', path, body);
    if (status === 401 || status === 403) throw new RemoteError('notPaired');
    if (status < 200 || status >= 300) throw new RemoteError('unknown', `status ${status}`);
  }

  /** The TV was idle when this began: now that it is awake, which buttons does it have? */
  private async learn(): Promise<void> {
    const r = await this.api.ask('GET', 'FireTV').catch(() => null);
    const noVolume = r?.status === 200 ? readNoVolume(r.body) : null;
    if (noVolume === null) return;
    const changed = noVolume !== this.known.noVolume;
    this.known = { noVolume, asked: true };
    if (!changed) return;
    this.features = this.make();
    this.tell.noVolume(noVolume);
    this.refresh();
  }

  // Not offered (features): how a text box, its Delete and its Enter work is not known well enough (docs/lanes/L5.md).
  async sendText(): Promise<SendTextResult> {
    throw new RemoteError('unknown', 'not on this TV');
  }
  async deleteChar(): Promise<void> {
    throw new RemoteError('unknown', 'not on this TV');
  }
  async enter(): Promise<void> {
    throw new RemoteError('unknown', 'not on this TV');
  }
  async listApps(): Promise<RemoteApp[]> {
    return [];
  }
  async openApp(): Promise<boolean> {
    return false;
  }

  /** After the key that is under way, for its keyUp. */
  protected hangUp(): void {
    void this.line(async () => this.api.close());
  }
}
