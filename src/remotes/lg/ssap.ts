/** LG's SSAP: JSON questions and answers with an id, over a WebSocket (LG's Connect SDK, Apache-2.0, is the reference). */
import type { WsLink } from '../link/ws';

export class SsapError extends Error {
  constructor(
    /** 0 = no answer in time, -1 = the link ended, else the TV's own number (401, 403, 404…). */
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'SsapError';
  }
}
export type Payload = Record<string, unknown>;
interface Pending {
  give(type: string, payload: Payload): void;
  fail(e: SsapError): void;
}

export class Ssap {
  private readonly pending = new Map<string, Pending>();
  private nextId = 1;
  ended = false;
  onEnd: (() => void) | null = null;

  constructor(readonly ws: WsLink) {
    ws.listen(
      (raw) => this.hear(raw),
      () => this.end(),
    );
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    const left = [...this.pending.values()];
    this.pending.clear();
    for (const p of left) p.fail(new SsapError(-1, 'closed'));
    this.onEnd?.();
  }
  close(): void {
    this.onEnd = null;
    this.end();
    this.ws.close();
  }

  private hear(raw: string): void {
    let m: { id?: unknown; type?: unknown; payload?: unknown; error?: unknown };
    try {
      m = JSON.parse(raw) as typeof m;
    } catch {
      return;
    }
    const id = String(m.id ?? '');
    const p = this.pending.get(id);
    if (!p) return;
    const payload = m.payload && typeof m.payload === 'object' ? (m.payload as Payload) : {};
    if (m.type === 'error' || payload.returnValue === false) {
      this.pending.delete(id);
      const words = String(m.error ?? payload.errorText ?? '');
      p.fail(new SsapError(Number(/^\d+/.exec(words)?.[0] ?? payload.errorCode ?? -2) || -2, words));
      return;
    }
    p.give(String(m.type), payload);
  }

  /** `onAnswer` hears every answer to this question until the returned function is called. */
  open(message: Payload, onAnswer: (type: string, payload: Payload) => void, onError: (e: SsapError) => void): () => void {
    const id = String(this.nextId++);
    if (this.ended) {
      onError(new SsapError(-1, 'closed'));
      return () => {};
    }
    this.pending.set(id, { give: onAnswer, fail: onError });
    this.ws.send(JSON.stringify({ ...message, id })).catch(() => {
      if (this.pending.delete(id)) onError(new SsapError(-1, 'closed'));
    });
    return () => this.pending.delete(id);
  }

  ask(message: Payload, ms: number): Promise<Payload> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        forget();
        reject(new SsapError(0, 'no answer'));
      }, ms);
      const forget = this.open(
        message,
        (_, payload) => {
          clearTimeout(timer);
          forget();
          resolve(payload);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        },
      );
    });
  }
  request(uri: string, payload?: Payload, ms = 3000): Promise<Payload> {
    return this.ask({ type: 'request', uri: `ssap://${uri}`, ...(payload ? { payload } : {}) }, ms);
  }
  subscribe(uri: string, onAnswer: (payload: Payload) => void, onError: (e: SsapError) => void): void {
    this.open({ type: 'subscribe', uri: `ssap://${uri}` }, (_, payload) => onAnswer(payload), onError);
  }
}
