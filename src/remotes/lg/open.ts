import { LinkError, type Link } from '../link/link';
import { WsLink } from '../link/ws';
import { OPEN_LIMIT_MS, type RemoteDeps, type Secret } from '../shared';
import type { Payload } from './ssap';

export const TLS = 3001;
export const PLAIN = 3000;

export const record = (v: unknown): Payload => (v && typeof v === 'object' ? (v as Payload) : {});
export const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export async function openWs(
  deps: RemoteDeps,
  { ip: host, port, path }: { ip: string; port: number; path: string },
  secret: Secret,
  signal: AbortSignal,
): Promise<WsLink> {
  let link: Link | undefined;
  const stop = () => link?.close();
  signal.addEventListener('abort', stop);
  try {
    link = await deps.wire.open({ host, port, tls: secret.tls ? { pin: secret.pin ?? null } : null }, OPEN_LIMIT_MS, signal);
    return await WsLink.open(link, { host, port, path, random: deps.wire.random, timeoutMs: OPEN_LIMIT_MS });
  } catch (e) {
    if (signal.aborted) throw new LinkError('aborted');
    throw e;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
