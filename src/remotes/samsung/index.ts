/**
 * Samsung TVs from 2016 (Tizen): JSON over a WebSocket. Samsung documents the service at port 8001 (/api/v2/, Smart View SDK)
 * but not the "samsung.remote.control" channel: that part follows other open projects, see docs/lanes/L5.md.
 * Never log what goes through here: it carries typed text and the token.
 */
import { idsOf, popularApps, sortedApps } from '../apps';
import { dropLastChar, fromBase64, fromUtf8, toBase64, utf8 } from '../link/bytes';
import { toRemoteError } from '../link/link';
import { WsLink, WsRefused } from '../link/ws';
import {
  abortable, ALLOW_LIMIT_MS, APP_NAME, BaseConnection, goodMacs, Inbox, KEY_LIMIT_MS, keySet, OPEN_LIMIT_MS, packSecret, readSecret, searchAll,
  type RemoteDeps, type RemoteHttp, type Secret,
} from '../shared';
import {
  REMOTE_KEYS, RemoteError, type RemoteApp, type RemoteConnection, type RemoteDevice, type RemoteFeatures, type RemoteKey, type RemoteProvider,
  type SendTextResult,
} from '../types';

const API = 8001;
const TLS = 8002;
const CHANNEL = '/api/v2/channels/samsung.remote.control';

const KEYS: Record<Exclude<RemoteKey, 'playPause'>, string> = {
  power: 'KEY_POWER', up: 'KEY_UP', down: 'KEY_DOWN', left: 'KEY_LEFT', right: 'KEY_RIGHT', ok: 'KEY_ENTER', back: 'KEY_RETURN',
  home: 'KEY_HOME', menu: 'KEY_MENU', volumeUp: 'KEY_VOLUP', volumeDown: 'KEY_VOLDOWN', mute: 'KEY_MUTE', channelUp: 'KEY_CHUP',
  channelDown: 'KEY_CHDOWN', rewind: 'KEY_REWIND', fastForward: 'KEY_FF',
  num0: 'KEY_0', num1: 'KEY_1', num2: 'KEY_2', num3: 'KEY_3', num4: 'KEY_4', num5: 'KEY_5', num6: 'KEY_6', num7: 'KEY_7', num8: 'KEY_8', num9: 'KEY_9',
};

interface TvInfo {
  device: RemoteDevice;
  /** Years that ask for a token speak TLS. */
  tls: boolean;
  macs: string[];
  remoteOff: boolean;
}

interface Message {
  event?: string;
  data?: unknown;
}
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

export function createSamsungRemote(deps: RemoteDeps): RemoteProvider {
  const { wire, net, http } = deps;

  async function info(ip: string, signal: AbortSignal): Promise<TvInfo | null> {
    let body: unknown;
    try {
      const r = await http({ method: 'GET', url: `http://${ip}:${API}/api/v2/`, timeoutMs: 3000, signal });
      if (r.status !== 200) return null;
      body = JSON.parse(fromUtf8(r.body));
    } catch {
      return null;
    }
    const d = record(record(body).device);
    if (!/samsung/i.test(text(d.type)) && !/samsung/i.test(text(record(body).type))) return null;
    let support: Record<string, unknown> = {};
    try {
      support = record(JSON.parse(text(record(body).isSupport) || '{}'));
    } catch {
      // Only a hint.
    }
    const name = (text(d.name) || text(record(body).name)).replace(/^\[TV\]\s*/, '').trim();
    return {
      device: {
        id: text(d.id) || text(d.duid) || `samsung:${ip}`,
        brand: 'samsung',
        name: name || 'Samsung TV',
        ...(text(d.modelName) ? { model: text(d.modelName) } : {}),
        ip,
      },
      tls: text(d.TokenAuthSupport) === 'true' || String(d.TokenAuthSupport) === 'true',
      macs: goodMacs([d.wifiMac]),
      remoteOff: text(support.remote_available) === 'false',
    };
  }

  /** Opens the channel and waits until the TV lets this phone in. `onWaiting`: the socket is open, the TV may be asking. */
  async function enter(ip: string, secret: Secret, limitMs: number, signal: AbortSignal, onWaiting?: () => void): Promise<{ channel: Channel; secret: Secret }> {
    const tls = !!secret.tls;
    const port = tls ? TLS : API;
    const name = encodeURIComponent(toBase64(utf8(APP_NAME)));
    const path = `${CHANNEL}?name=${name}${secret.token ? `&token=${encodeURIComponent(secret.token)}` : ''}`;
    const link = await wire.open({ host: ip, port, tls: tls ? { pin: secret.pin ?? null } : null }, OPEN_LIMIT_MS, signal).catch((e: unknown) => {
      throw toRemoteError(e);
    });
    let channel: Channel | null = null;
    const stop = () => (channel ? channel.close() : link.close());
    signal.addEventListener('abort', stop);
    try {
      const ws = await WsLink.open(link, { host: ip, port, path, random: wire.random, timeoutMs: OPEN_LIMIT_MS });
      channel = new Channel(ws);
      const answer = channel.inbox.next((m) => /^ms\.channel\.(connect|unauthorized|timeOut)$/.test(m.event ?? '') || m.event === 'ms.error', limitMs);
      channel.start();
      onWaiting?.();
      const m = await abortable(answer, signal);
      if (m?.event === 'ms.channel.connect') {
        const token = text(record(m.data).token);
        return { channel, secret: { ...secret, ...(token ? { token } : {}), ...(tls ? { pin: link.fingerprint } : {}) } };
      }
      // "unauthorized" = Deny, or access switched off on the TV. A TV that hangs up without a word said no too.
      throw new RemoteError(m ? (m.event === 'ms.channel.timeOut' ? 'timeout' : 'denied') : channel.ended ? 'denied' : 'timeout');
    } catch (e) {
      stop();
      if (signal.aborted) throw new RemoteError('cancelled');
      if (e instanceof WsRefused) throw new RemoteError(e.status === 401 || e.status === 403 ? 'denied' : 'unreachable');
      throw toRemoteError(e);
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  return {
    brand: 'samsung',

    async discover(onFound, signal) {
      const asked = new Set<string>();
      const ask = (ip: string) => {
        if (asked.has(ip)) return;
        asked.add(ip);
        void info(ip, signal).then((i) => {
          if (signal.aborted) return;
          // Silent this time (it was waking up): the next announcement may ask again.
          if (!i) asked.delete(ip);
          else if (!i.remoteOff) onFound(i.device);
        });
      };
      const searches = [net.mdnsBrowse('_samsungmsf._tcp', (s) => ask(s.ip), signal)];
      if (net.ssdpAvailable) {
        searches.push(net.ssdpSearch(['urn:samsung.com:device:RemoteControlReceiver:1'], (a) => ask(a.ip), signal));
      }
      await searchAll(searches);
    },

    async probe(ip, signal) {
      const i = await info(ip, signal);
      return i && !i.remoteOff ? i.device : null;
    },

    async pair(device, ui, signal) {
      const i = await info(device.ip, signal);
      if (signal.aborted) throw new RemoteError('cancelled');
      if (!i) throw new RemoteError('unreachable');
      if (i.remoteOff) throw new RemoteError('blocked');
      const { channel, secret } = await enter(device.ip, { tls: i.tls, macs: i.macs }, ALLOW_LIMIT_MS, signal, () => ui.onPrompt());
      channel.close();
      return packSecret(secret);
    },

    async connect(device, packed, signal) {
      const known = readSecret(packed);
      try {
        const { channel, secret } = await enter(device.ip, known, 8000, signal);
        const next = packSecret(secret);
        if (next !== packSecret(known)) deps.onSecret?.(device, next);
        return new SamsungConnection(device, channel, http);
      } catch (e) {
        // The TV no longer knows this phone: only pairing again helps.
        if (e instanceof RemoteError && e.code === 'denied') throw new RemoteError('notPaired');
        throw e;
      }
    },
  };
}

class Channel {
  readonly inbox = new Inbox<Message>();
  ended = false;
  onMessage: ((m: Message) => void) | null = null;
  onEnd: (() => void) | null = null;
  constructor(readonly ws: WsLink) {}

  start(): void {
    this.ws.listen(
      (raw) => {
        let m: Message;
        try {
          m = JSON.parse(raw) as Message;
        } catch {
          return;
        }
        this.onMessage?.(m);
        this.inbox.push(m);
      },
      () => {
        this.ended = true;
        this.inbox.end();
        this.onEnd?.();
      },
    );
  }
  control(params: Record<string, string>): Promise<void> {
    return this.ws.send(JSON.stringify({ method: 'ms.remote.control', params }));
  }
  emit(event: string, data: unknown): Promise<void> {
    return this.ws.send(JSON.stringify({ method: 'ms.channel.emit', params: { event, to: 'host', data } }));
  }
  close(): void {
    this.ended = true;
    this.inbox.end();
    this.ws.close();
  }
}

class SamsungConnection extends BaseConnection implements RemoteConnection {
  features: RemoteFeatures = { keys: keySet(REMOTE_KEYS), text: 'blind', apps: 'popular' };
  private installed: (RemoteApp & { type: number })[] | null = null;
  /** The TV says when its keyboard opens and closes; null = it has not said anything yet. */
  private keyboard: boolean | null = null;
  /** "SendInputString" replaces the whole box, so what is in it has to be known to add or delete. Memory only. */
  private inBox = '';
  private playing = true;

  constructor(
    device: RemoteDevice,
    private readonly channel: Channel,
    private readonly http: RemoteHttp,
  ) {
    super(device);
    channel.onMessage = (m) => this.hear(m);
    channel.onEnd = () => this.drop();
    // Newer TVs do not answer this any more: then the popular list stays.
    channel.emit('ed.installedApp.get', '').catch(() => {});
  }

  private hear(m: Message): void {
    if (m.event === 'ms.remote.imeStart') {
      this.keyboard = true;
      this.inBox = '';
    } else if (m.event === 'ms.remote.imeUpdate') {
      this.inBox = fromUtf8(fromBase64(text(m.data)));
    } else if (m.event === 'ms.remote.imeEnd' || m.event === 'ms.remote.imeDone') {
      this.keyboard = m.event === 'ms.remote.imeDone' ? this.keyboard : false;
      if (!this.keyboard) this.inBox = '';
    } else if (m.event === 'ed.installedApp.get') {
      const list = record(m.data).data;
      if (!Array.isArray(list)) return;
      this.installed = list.map(record).flatMap((a) => (text(a.appId) && text(a.name) ? [{ id: text(a.appId), name: text(a.name), type: Number(a.app_type) }] : []));
      if (this.installed.length) {
        this.features = { ...this.features, apps: 'list' };
        this.refresh();
      }
    }
  }

  async press(key: RemoteKey): Promise<void> {
    this.mustBeOpen();
    let code: string;
    if (key === 'playPause') {
      code = this.playing ? 'KEY_PAUSE' : 'KEY_PLAY';
      this.playing = !this.playing;
    } else code = KEYS[key];
    await this.control({ Cmd: 'Click', DataOfCmd: code, Option: 'false', TypeOfRemote: 'SendRemoteKey' });
    await this.channel.ws.settled(KEY_LIMIT_MS);
  }

  async sendText(value: string): Promise<SendTextResult> {
    this.mustBeOpen();
    if (this.keyboard === false) return 'noTextBox';
    await this.setBox(this.inBox + value);
    return 'unknown';
  }
  async deleteChar(): Promise<void> {
    this.mustBeOpen();
    if (this.inBox) await this.setBox(dropLastChar(this.inBox));
  }
  async enter(): Promise<void> {
    this.mustBeOpen();
    await this.control({ TypeOfRemote: 'SendInputEnd' });
    this.inBox = '';
  }
  private async setBox(value: string): Promise<void> {
    this.inBox = value;
    await this.control({ Cmd: toBase64(utf8(value)), DataOfCmd: 'base64', TypeOfRemote: 'SendInputString' });
  }

  async listApps(): Promise<RemoteApp[]> {
    return this.installed?.length ? sortedApps(this.installed.map(({ id, name }) => ({ id, name }))) : popularApps('samsung');
  }

  async openApp(app: RemoteApp): Promise<boolean> {
    this.mustBeOpen();
    const ids = idsOf('samsung', app);
    const base = `http://${this.device.ip}:${API}/api/v2/applications/`;
    let missing = 0;
    for (const id of ids) {
      try {
        const r = await this.http({ method: 'POST', url: base + encodeURIComponent(id), timeoutMs: 4000 });
        if (r.status >= 200 && r.status < 300) return true;
        if (r.status === 404) missing++;
      } catch {
        // Fall back to the channel.
      }
    }
    if (missing === ids.length) return false;
    const known = this.installed?.find((a) => ids.includes(a.id));
    const answer = this.channel.inbox.next((m) => m.event === 'ed.apps.launch', 1500);
    await this.channel.emit('ed.apps.launch', { action_type: known && known.type !== 2 ? 'NATIVE_LAUNCH' : 'DEEP_LINK', appId: known?.id ?? ids[0] });
    const said = await answer;
    // No answer is no proof either way: only a clear "no" counts as a failure.
    return !said || text(said.data) === '' || text(said.data) === '200';
  }

  protected hangUp(): void {
    this.channel.close();
  }
  private async control(params: Record<string, string>): Promise<void> {
    try {
      await this.channel.control(params);
    } catch (e) {
      throw toRemoteError(e);
    }
  }
}
