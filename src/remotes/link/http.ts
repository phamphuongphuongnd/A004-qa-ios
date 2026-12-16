/**
 * HTTP/1.1 to a TV with a certificate of its own making, over the pinned link: the phone's normal clients refuse such a
 * certificate, and must go on refusing it. One request at a time; the link is kept for the next one when the TV allows.
 */
import { inLine } from '../shared';
import { concat, fromUtf8, utf8 } from './bytes';
import { LinkError, type Link, type Wire } from './link';

export interface HttpAnswer {
  status: number;
  body: string;
}
const OPEN_MS = 2000;
const MAX_BYTES = 256 * 1024;
const NONE: Uint8Array = new Uint8Array(0);

export class PinnedHttp {
  private link: Link | null = null;
  private rest: Uint8Array = NONE;
  private heard = false;
  private readonly line = inLine();
  private readonly end = new AbortController();

  /** `pin` null ONLY while pairing: the first certificate seen is kept, and every later link must show it again. */
  constructor(
    private readonly wire: Wire,
    private readonly host: string,
    private readonly port: number,
    private pin: string | null,
  ) {}
  get fingerprint(): string | null {
    return this.pin;
  }

  /** Throws LinkError; `timeout` when no full answer came within `timeoutMs`. */
  request(method: 'GET' | 'POST', path: string, headers: Record<string, string>, body: string | null, timeoutMs: number): Promise<HttpAnswer> {
    const content = utf8(body ?? '');
    const head = [
      `${method} ${path} HTTP/1.1`,
      `Host: ${this.host}:${this.port}`,
      ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
      ...(method === 'POST' ? [`Content-Length: ${content.length}`] : []),
    ];
    const message = concat(utf8(`${head.join('\r\n')}\r\n\r\n`), content);
    return this.line(async () => {
      for (;;) {
        if (this.end.signal.aborted) throw new LinkError('closed');
        const kept = this.link !== null;
        const link = (this.link ??= await this.open());
        this.heard = false;
        let late = false;
        const timer = setTimeout(() => {
          late = true;
          link.close();
        }, timeoutMs);
        try {
          await link.write(message);
          const { answer, keep } = await this.read(link);
          if (!keep) this.letGo();
          return answer;
        } catch (e) {
          this.letGo();
          if (late) throw new LinkError('timeout');
          // The TV had let go of the old link before this request reached it.
          if (kept && !this.heard) continue;
          throw e;
        } finally {
          clearTimeout(timer);
        }
      }
    });
  }
  close(): void {
    this.end.abort();
    this.letGo();
  }

  private async open(): Promise<Link> {
    const link = await this.wire.open({ host: this.host, port: this.port, tls: { pin: this.pin } }, OPEN_MS, this.end.signal);
    this.pin = link.fingerprint;
    return link;
  }
  private letGo(): void {
    this.link?.close();
    this.link = null;
    this.rest = NONE;
  }

  private async read(link: Link): Promise<{ answer: HttpAnswer; keep: boolean }> {
    let head = '';
    let status = 0;
    do {
      head = fromUtf8(await this.until(link, '\r\n\r\n'));
      status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1]);
      if (!status) throw new LinkError('closed');
    } while (status === 100);
    const header = (name: string) => new RegExp(`^${name}:[ \\t]*(.*?)[ \\t\\r]*$`, 'im').exec(head)?.[1]?.toLowerCase();
    let keep = header('connection') !== 'close' && head.startsWith('HTTP/1.1');
    let body: Uint8Array = NONE;
    if (status === 204 || status === 304) {
      // No body.
    } else if (header('transfer-encoding')?.includes('chunked')) {
      body = await this.chunks(link);
    } else if (header('content-length') !== undefined) {
      body = await this.take(link, Number(header('content-length')));
    } else {
      keep = false;
      while (await this.more(link));
      body = this.rest;
    }
    return { answer: { status, body: fromUtf8(body) }, keep };
  }
  private async chunks(link: Link): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    for (;;) {
      const size = parseInt(fromUtf8(await this.until(link, '\r\n')), 16);
      if (!(size >= 0)) throw new LinkError('closed');
      if (size === 0) break;
      parts.push(await this.take(link, size));
      await this.take(link, 2);
    }
    // The lines after the last part, up to an empty one.
    while (fromUtf8(await this.until(link, '\r\n')) !== '\r\n');
    return concat(...parts);
  }

  private async more(link: Link): Promise<boolean> {
    const bytes = await link.read();
    if (!bytes) return false;
    this.heard = true;
    this.rest = concat(this.rest, bytes);
    if (this.rest.length > MAX_BYTES) throw new LinkError('closed');
    return true;
  }
  private async take(link: Link, count: number): Promise<Uint8Array> {
    if (!(count >= 0 && count <= MAX_BYTES)) throw new LinkError('closed');
    while (this.rest.length < count) if (!(await this.more(link))) throw new LinkError('closed');
    const out = this.rest.slice(0, count);
    this.rest = this.rest.slice(count);
    return out;
  }
  /** Everything up to and with `mark`. */
  private async until(link: Link, mark: string): Promise<Uint8Array> {
    const m = utf8(mark);
    for (let from = 0; ; ) {
      for (let i = from; i + m.length <= this.rest.length; i++) {
        if (m.every((b, k) => this.rest[i + k] === b)) return this.take(link, i + m.length);
      }
      from = Math.max(0, this.rest.length - m.length + 1);
      if (!(await this.more(link))) throw new LinkError('closed');
    }
  }
}
