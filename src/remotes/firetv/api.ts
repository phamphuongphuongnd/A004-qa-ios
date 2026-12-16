/**
 * The local control API of Fire TV. Amazon does not publish it: everything here follows the notes and measurements of the
 * open project Firehose Remote (MIT, Austrian Canvas Society), read to understand; no code of it is used. Never log what
 * goes through: the PIN and the token.
 */
import { PinnedHttp, type HttpAnswer } from '../link/http';
import { LinkError } from '../link/link';
import { pause, type RemoteDeps } from '../shared';
import { RemoteError } from '../types';

const API_PORT = 8080;
/** Plain HTTP, and it answers while the API above sleeps. */
const DIAL = ':8009/apps/FireTVRemote';
/** The same in every Fire TV and in Amazon's own app: it says nothing about who is asking. The token does. */
const API_KEY = '0987654321';
const ANSWER_MS = 1500;
const WAKE_TRY_MS = 2000;
const WAKE_TRY_EVERY_MS = 2500;
const WAKE_TRIES = 2;
/** From the wake until the API listens: 0.5–1.8 s measured, and half as much again. */
const API_UP_MS = 3000;
const LOOK_EVERY_MS = 250;

/** A TV left alone stops listening (refused) or stops answering (timeout), though it is there: wake it and ask again. */
export const isIdle = (e: unknown): boolean => e instanceof LinkError && (e.kind === 'refused' || e.kind === 'timeout' || e.kind === 'closed');

/** GET: is a Fire TV at this address? POST: wake it. */
export const dial = (http: RemoteDeps['http'], ip: string, method: 'GET' | 'POST', signal?: AbortSignal): Promise<boolean> =>
  http({ method, url: `http://${ip}${DIAL}`, ...(method === 'POST' ? { body: '' } : {}), timeoutMs: WAKE_TRY_MS, signal }).then(
    (r) => r.status >= 200 && r.status < 300,
    () => false,
  );

export class FireTvApi {
  private readonly https: PinnedHttp;
  private over = false;

  constructor(
    private readonly deps: RemoteDeps,
    private readonly ip: string,
    pin: string | null,
    public token: string | null,
  ) {
    this.https = new PinnedHttp(deps.wire, ip, API_PORT, pin);
  }
  get fingerprint(): string | null {
    return this.https.fingerprint;
  }
  ask(method: 'GET' | 'POST', path: string, body?: object, timeoutMs = ANSWER_MS): Promise<HttpAnswer> {
    return this.https.request(
      method,
      `/v1/${path}`,
      { 'X-Api-Key': API_KEY, ...(this.token ? { 'X-Client-Token': this.token } : {}), 'Content-Type': 'application/json' },
      body ? JSON.stringify(body) : null,
      timeoutMs,
    );
  }

  /** `ask`, and once more after waking it when it was idle. */
  async askAwake(method: 'GET' | 'POST', path: string, body?: object): Promise<HttpAnswer> {
    try {
      return await this.ask(method, path, body);
    } catch (e) {
      if (!isIdle(e) || this.over) throw e;
      await this.rouse();
      return this.ask(method, path, body);
    }
  }
  /** Throws 'unreachable' when it does not come. Short: "Turn on TV" is there for a TV in deep sleep. */
  async rouse(macs: string[] = []): Promise<void> {
    for (let left = WAKE_TRIES; ; left--) {
      const from = Date.now();
      if (macs.length) void this.deps.wire.wake(macs, this.ip).catch(() => {});
      if (await dial(this.deps.http, this.ip, 'POST')) break;
      if (left <= 1 || this.over) throw new RemoteError('unreachable', 'asleep');
      await pause(WAKE_TRY_EVERY_MS - (Date.now() - from));
    }
    for (const end = Date.now() + API_UP_MS; !this.over && Date.now() < end; await pause(LOOK_EVERY_MS)) {
      try {
        // Any answer will do, a "no" too: it listens.
        await this.ask('GET', 'FireTV/status', undefined, 1000);
        return;
      } catch (e) {
        if (!isIdle(e)) throw e;
      }
    }
    throw new RemoteError('unreachable', 'the remote service does not start');
  }
  close(): void {
    this.over = true;
    this.https.close();
  }
}
