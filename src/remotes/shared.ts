import type { LanNetwork } from '@/net/types';

import type { Wire } from './link/link';
import { RemoteError, type RemoteConnection, type RemoteDevice, type RemoteFeatures, type RemoteKey } from './types';

/** The name the TV shows in its "Allow?" box and in its list of phones. */
export const APP_NAME = 'TVBeam';
/** How long the user has to choose Allow (S-24 counts it down). */
export const ALLOW_LIMIT_MS = 30_000;
export const OPEN_LIMIT_MS = 4000;
/** A TV that needs longer than this to take one key: do not wait for it, but do not send the next one either. */
export const KEY_LIMIT_MS = 1500;

/** Same shape as `LanHttp` of src/net/http.ts (lane L2). */
export type RemoteHttp = (request: {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}) => Promise<{ status: number; body: Uint8Array }>;

export interface RemoteDeps {
  wire: Wire;
  net: LanNetwork;
  http: RemoteHttp;
  /** The TV gave a new token, or its address for waking it is now known: keep this secret instead of the old one. */
  onSecret?(device: RemoteDevice, secret: string): void;
}

/** What is kept in secure storage, as JSON. Opaque outside its maker's folder, except `macs` (Wake-on-LAN). */
export interface Secret {
  /** Samsung token / LG client-key. */
  token?: string;
  /** SHA-256 of the TV's certificate. */
  pin?: string | null;
  tls?: boolean;
  macs?: string[];
  /** Fire TV: it said it has no say over the volume. */
  noVolume?: boolean;
}
export const packSecret = (s: Secret): string => JSON.stringify(s);
export function readSecret(text: string): Secret {
  try {
    const s: unknown = JSON.parse(text);
    if (s && typeof s === 'object') return s as Secret;
  } catch {
    // Fall through: unreadable = not paired.
  }
  throw new RemoteError('notPaired');
}

const MAC = /^([0-9a-f]{2}[:-]?){5}[0-9a-f]{2}$/i;
export const goodMacs = (macs: unknown[]): string[] => [
  ...new Set(macs.filter((m): m is string => typeof m === 'string' && MAC.test(m) && !/^(00[:-]?){5}00$/.test(m)).map((m) => m.toLowerCase())),
];

/** Ends early when `signal` aborts (RemoteError 'cancelled'). */
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new RemoteError('cancelled'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new RemoteError('cancelled'));
    signal.addEventListener('abort', onAbort);
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
/** null after `ms`. */
export function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Messages of one connection: hand out to whoever waits, remember nothing. */
export class Inbox<T> {
  private waiting: { match: (m: T) => boolean; give: (m: T | null) => void }[] = [];
  private ended = false;

  push(message: T): void {
    const found = this.waiting.filter((w) => w.match(message));
    this.waiting = this.waiting.filter((w) => !found.includes(w));
    for (const w of found) w.give(message);
  }
  /** Call BEFORE sending the question. null = the link ended, or `ms` passed. */
  next(match: (m: T) => boolean, ms: number): Promise<T | null> {
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((w) => w !== entry);
        resolve(null);
      }, ms);
      const entry = {
        match,
        give: (m: T | null) => {
          clearTimeout(timer);
          resolve(m);
        },
      };
      this.waiting.push(entry);
    });
  }
  end(): void {
    this.ended = true;
    for (const w of this.waiting.splice(0)) w.give(null);
  }
}

/** Listeners, "closed" and the features that can still grow once the TV has answered. */
export abstract class BaseConnection implements Pick<RemoteConnection, 'device' | 'features' | 'subscribe' | 'close'> {
  private readonly listeners = new Set<(connected: boolean) => void>();
  private over = false;
  abstract readonly features: RemoteFeatures;
  constructor(readonly device: RemoteDevice) {}

  subscribe(listener: (connected: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  protected get ended(): boolean {
    return this.over;
  }
  /** The features changed: listeners hear "still connected" and read them again. */
  protected refresh(): void {
    if (!this.over) for (const l of [...this.listeners]) l(true);
  }
  /** The link dropped. */
  protected drop(): void {
    if (this.over) return;
    this.over = true;
    this.hangUp();
    for (const l of [...this.listeners]) l(false);
  }
  /** On purpose: nobody is told. */
  close(): void {
    if (this.over) return;
    this.over = true;
    this.listeners.clear();
    this.hangUp();
  }
  protected abstract hangUp(): void;
  protected mustBeOpen(): void {
    if (this.over) throw new RemoteError('unreachable', 'not connected');
  }
}

export const keySet = (keys: readonly RemoteKey[], without: readonly RemoteKey[] = []): ReadonlySet<RemoteKey> =>
  new Set(keys.filter((k) => !without.includes(k)));
export const NUMBER_KEYS: readonly RemoteKey[] = ['num0', 'num1', 'num2', 'num3', 'num4', 'num5', 'num6', 'num7', 'num8', 'num9'];
export const CHANNEL_KEYS: readonly RemoteKey[] = ['channelUp', 'channelDown', ...NUMBER_KEYS];
export const PLAY_KEYS: readonly RemoteKey[] = ['rewind', 'playPause', 'fastForward'];

/** Runs a search until `signal` aborts; one that cannot run (no multicast on iPhone) does not stop the others. */
export async function searchAll(searches: Promise<void>[]): Promise<void> {
  const ends = await Promise.allSettled(searches);
  const failed = ends.find((e) => e.status === 'rejected');
  if (failed && ends.every((e) => e.status === 'rejected')) throw failed.reason;
}

export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** Jobs one after another, in the order they came; one that fails does not stop the next. */
export function inLine(): <T>(job: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (job) => {
    const mine = last.then(job);
    last = mine.catch(() => {});
    return mine;
  };
}

/** One value out of the small XML files TVs describe themselves with; '' = not there. */
export const xmlTag = (xml: string, name: string): string => xmlText(new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`, 'i').exec(xml)?.[1] ?? '');
export const xmlText = (raw: string): string =>
  raw
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (all, n: string) => {
      const code = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .trim();
