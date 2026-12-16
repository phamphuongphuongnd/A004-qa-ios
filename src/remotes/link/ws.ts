/**
 * WebSocket client (RFC 6455) over a Link. Not React Native's own: that one cannot pin a TV's self-signed certificate, and
 * leaves over mobile data when the Wi-Fi has no internet. A ping doubles as "have you read what I sent?", which is how
 * holding a key keeps pace with a slow TV.
 */
import { concat, fromUtf8, toBase64, utf8 } from './bytes';
import { LinkError, type Link } from './link';

export interface WsOptions {
  host: string;
  port: number;
  path: string;
  random(count: number): Uint8Array;
  timeoutMs: number;
  /** Silence after which a TV that used to answer is gone. */
  deadAfterMs?: number;
  pingEveryMs?: number;
}
/** The TV answered the handshake with something else than "switching protocols". */
export class WsRefused extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
    this.name = 'WsRefused';
  }
}

const MAX_HEADER = 16 * 1024;
const MAX_MESSAGE = 8 * 1024 * 1024;
const WRITE_LIMIT_MS = 5000;
/** How long the first ping may take before this TV counts as one that never answers them. */
const FIRST_PONG_MS = 400;
const OP = { continuation: 0, text: 1, binary: 2, close: 8, ping: 9, pong: 10 } as const;

export class WsLink {
  /** Set once by the owner; text that came before is kept for it. */
  private textListener: ((text: string) => void) | null = null;
  private closeListener: (() => void) | null = null;
  private waitingText: string[] = [];
  private waitingBytes: Uint8Array = new Uint8Array(0);
  private parts: Uint8Array[] = [];
  private partsSize = 0;
  private pings: (() => void)[] = [];
  private lastHeard = Date.now();
  /** true = this TV answers pings, so silence means something. */
  private talksPing = false;
  private firstPing: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  private _closed = false;

  private constructor(
    private readonly link: Link,
    private readonly options: WsOptions,
  ) {}

  get closed(): boolean {
    return this._closed;
  }
  get fingerprint(): string | null {
    return this.link.fingerprint;
  }
  get canConfirm(): boolean {
    return this.talksPing;
  }

  static async open(link: Link, options: WsOptions): Promise<WsLink> {
    const ws = new WsLink(link, options);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        link.close();
        reject(new LinkError('timeout'));
      }, options.timeoutMs);
    });
    try {
      await Promise.race([ws.handshake(), late]);
    } catch (e) {
      link.close();
      throw e;
    } finally {
      clearTimeout(timer);
    }
    void ws.readAll();
    ws.timer = setInterval(() => ws.keepAlive(), options.pingEveryMs ?? 5000);
    const first = ws.ping();
    ws.firstPing = Promise.race([first, new Promise((resolve) => setTimeout(resolve, FIRST_PONG_MS))]);
    return ws;
  }

  listen(onText: (text: string) => void, onClose: () => void): void {
    this.textListener = onText;
    this.closeListener = onClose;
    for (const t of this.waitingText.splice(0)) onText(t);
    if (this._closed) onClose();
  }

  /** Resolves once the phone has handed it over. */
  send(text: string): Promise<void> {
    return this.frame(OP.text, utf8(text));
  }

  /**
   * Waits until the TV has read everything sent so far (it answers a ping after it). false = it did not within `limitMs`,
   * or this TV never answers pings.
   */
  async settled(limitMs: number): Promise<boolean> {
    if (!this.talksPing) await this.firstPing;
    if (!this.talksPing || this._closed) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), limitMs)));
    const answered = this.ping().then(() => !this._closed);
    const ok = await Promise.race([answered, late]);
    clearTimeout(timer);
    return ok;
  }

  close(): void {
    if (this._closed) return;
    // 1000 = normal. Not waited for: the TV may be gone.
    const goodbye = this.frame(OP.close, Uint8Array.of(0x03, 0xe8)).catch(() => {});
    this.finish(false);
    const cut = setTimeout(() => this.link.close(), 300);
    void goodbye.then(() => {
      clearTimeout(cut);
      this.link.close();
    });
  }

  private finish(tell: boolean): void {
    if (this._closed) return;
    this._closed = true;
    if (this.timer) clearInterval(this.timer);
    for (const p of this.pings.splice(0)) p();
    if (tell) this.closeListener?.();
  }
  private lost(): void {
    this.finish(true);
    this.link.close();
  }

  private async handshake(): Promise<void> {
    const { host, port, path, random } = this.options;
    await this.link.write(
      utf8(
        `GET ${path} HTTP/1.1\r\nHost: ${host}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${toBase64(random(16))}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      ),
    );
    let head: Uint8Array = new Uint8Array(0);
    for (;;) {
      const more = await this.link.read();
      if (!more) throw new LinkError('closed');
      head = concat(head, more);
      const end = endOfHeader(head);
      if (end < 0) {
        if (head.length > MAX_HEADER) throw new LinkError('unreachable');
        continue;
      }
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(fromUtf8(head.subarray(0, end)))?.[1] ?? 0);
      if (status !== 101) throw new WsRefused(status);
      this.waitingBytes = head.slice(end);
      return;
    }
  }

  private async readAll(): Promise<void> {
    try {
      let left = this.waitingBytes;
      for (;;) {
        left = this.take(left);
        if (this._closed) return;
        const more = await this.link.read();
        if (!more || this._closed) break;
        this.lastHeard = Date.now();
        left = left.length ? concat(left, more) : more;
      }
    } catch {
      // Not WebSocket, or too large: the same as a lost link.
    }
    this.lost();
  }

  /** Handles every whole frame and returns the rest. */
  private take(data: Uint8Array): Uint8Array {
    let at = 0;
    for (;;) {
      if (data.length - at < 2) break;
      const b0 = data[at]!;
      const b1 = data[at + 1]!;
      let size = b1 & 0x7f;
      let from = at + 2;
      if (size === 126) {
        if (data.length < from + 2) break;
        size = (data[from]! << 8) | data[from + 1]!;
        from += 2;
      } else if (size === 127) {
        if (data.length < from + 8) break;
        size = 0;
        for (let i = 0; i < 8; i++) size = size * 256 + data[from + i]!;
        from += 8;
      }
      // A server must not mask; some TVs' libraries might.
      const mask = b1 & 0x80 ? data.subarray(from, from + 4) : null;
      if (mask) from += 4;
      if (size > MAX_MESSAGE) throw new LinkError('closed');
      if (data.length < from + size) break;
      let body = data.subarray(from, from + size);
      if (mask) body = body.map((b, i) => b ^ mask[i & 3]!);
      at = from + size;
      this.onFrame(b0 & 0x0f, !!(b0 & 0x80), body);
      if (this._closed) return new Uint8Array(0);
    }
    return at ? data.slice(at) : data;
  }

  private onFrame(op: number, last: boolean, body: Uint8Array): void {
    if (op === OP.ping) {
      void this.frame(OP.pong, body.slice()).catch(() => {});
    } else if (op === OP.pong) {
      this.talksPing = true;
      this.pings.shift()?.();
    } else if (op === OP.close) {
      void this.frame(OP.close, body.slice(0, 2)).catch(() => {});
      this.lost();
    } else {
      this.partsSize += body.length;
      if (this.partsSize > MAX_MESSAGE) throw new LinkError('closed');
      this.parts.push(body.slice());
      if (!last) return;
      const text = fromUtf8(this.parts.length === 1 ? this.parts[0]! : concat(...this.parts));
      this.parts = [];
      this.partsSize = 0;
      if (this.textListener) this.textListener(text);
      else this.waitingText.push(text);
    }
  }

  private ping(): Promise<void> {
    return new Promise((resolve) => {
      this.pings.push(resolve);
      this.frame(OP.ping, new Uint8Array(0)).catch(() => resolve());
    });
  }
  private keepAlive(): void {
    if (this.talksPing && Date.now() - this.lastHeard > (this.options.deadAfterMs ?? 12_000)) this.lost();
    // One unanswered ping is enough to know; a TV that never answers does not get a growing list.
    else if (this.pings.length === 0) void this.ping();
  }

  private async frame(op: number, body: Uint8Array): Promise<void> {
    if (this._closed) throw new LinkError('closed');
    const mask = this.options.random(4);
    const size = body.length;
    const head =
      size < 126
        ? [0x80 | op, 0x80 | size]
        : size < 65536
          ? [0x80 | op, 0x80 | 126, size >> 8, size & 255]
          : [0x80 | op, 0x80 | 127, 0, 0, 0, 0, (size >>> 24) & 255, (size >> 16) & 255, (size >> 8) & 255, size & 255];
    const timer = setTimeout(() => this.lost(), WRITE_LIMIT_MS);
    try {
      await this.link.write(concat(Uint8Array.from(head), mask, body.map((b, i) => b ^ mask[i & 3]!)));
    } finally {
      clearTimeout(timer);
    }
  }
}

function endOfHeader(b: Uint8Array): number {
  for (let i = 3; i < b.length; i++) if (b[i] === 10 && b[i - 1] === 13 && b[i - 2] === 10 && b[i - 3] === 13) return i + 1;
  return -1;
}
