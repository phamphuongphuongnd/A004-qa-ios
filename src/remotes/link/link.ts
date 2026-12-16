/** One connection to a TV, over modules/tvbeam-tls. Everything above it (WebSocket, protobuf) is TypeScript. */
import { RemoteError } from '../types';
import { toHex } from './bytes';
import type { NativeTls } from './native';

export type LinkErrorKind = 'refused' | 'timeout' | 'unreachable' | 'tls' | 'certChanged' | 'notHome' | 'closed' | 'aborted';
export class LinkError extends Error {
  constructor(readonly kind: LinkErrorKind) {
    super(kind);
    this.name = 'LinkError';
  }
}
const KINDS: Record<string, LinkErrorKind> = {
  ERR_REFUSED: 'refused', ERR_TIMEOUT: 'timeout', ERR_TLS: 'tls', ERR_CERT_CHANGED: 'certChanged', ERR_NOT_HOME: 'notHome', ERR_CLOSED: 'closed',
};

export interface LinkTarget {
  host: string;
  port: number;
  /** null = plain TCP. `pin` null ONLY while pairing: the certificate seen then is the one to keep. */
  tls: { pin: string | null; identity?: boolean } | null;
}
export interface Link {
  /** The TV's certificate (DER) and its SHA-256; null without TLS. */
  readonly certificate: Uint8Array | null;
  readonly fingerprint: string | null;
  /** null = ended. */
  read(): Promise<Uint8Array | null>;
  write(bytes: Uint8Array): Promise<void>;
  close(): void;
}

/** What the makers need from the phone; jest gives a Node version (qa/mocks/nativeTls.js). */
export interface Wire {
  open(target: LinkTarget, timeoutMs: number, signal: AbortSignal): Promise<Link>;
  /** This phone's certificate, for Android TV. */
  identity(): Promise<Uint8Array>;
  wake(macs: string[], host: string): Promise<void>;
  sha256(bytes: Uint8Array): Promise<Uint8Array>;
  random(count: number): Uint8Array;
}

export interface WireDeps {
  native: NativeTls;
  sha256(bytes: Uint8Array): Promise<Uint8Array>;
  random(count: number): Uint8Array;
}

let nextId = 1;

export function createWire({ native, sha256, random }: WireDeps): Wire {
  return {
    sha256,
    random,
    identity: () => native.identity(),
    wake: (macs, host) => native.wake(macs, host),
    async open({ host, port, tls }, timeoutMs, signal) {
      if (signal.aborted) throw new LinkError('aborted');
      const id = nextId++;
      let certificate: Uint8Array;
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        native.close(id);
      };
      signal.addEventListener('abort', close);
      try {
        certificate = await native.open(id, host, port, !!tls, tls?.pin ?? null, !!tls?.identity, timeoutMs);
      } catch (e) {
        closed = true;
        throw new LinkError(signal.aborted ? 'aborted' : (KINDS[(e as { code?: string }).code ?? ''] ?? 'unreachable'));
      } finally {
        signal.removeEventListener('abort', close);
      }
      if (signal.aborted) {
        close();
        throw new LinkError('aborted');
      }
      return {
        certificate: tls ? certificate : null,
        fingerprint: tls ? toHex(await sha256(certificate)) : null,
        async read() {
          if (closed) return null;
          const bytes = await native.read(id);
          return bytes.length && !closed ? bytes : null;
        },
        async write(bytes) {
          if (closed) throw new LinkError('closed');
          try {
            await native.write(id, bytes);
          } catch {
            throw new LinkError('closed');
          }
        },
        close,
      };
    },
  };
}

/** Before the TV has agreed to anything: which message the user gets. */
export function toRemoteError(e: unknown): RemoteError {
  if (e instanceof RemoteError) return e;
  if (e instanceof LinkError) {
    if (e.kind === 'aborted') return new RemoteError('cancelled');
    // Another certificate = not the TV that was paired, as far as the phone can tell: pair again.
    if (e.kind === 'certChanged') return new RemoteError('notPaired', 'certificate changed');
    return new RemoteError('unreachable', e.kind);
  }
  return new RemoteError('unknown', e instanceof Error ? e.message : undefined);
}
