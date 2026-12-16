/** `protocol:network:mime:additional`, the way UPnP names a stream. */
export interface ProtocolInfo {
  protocol: string;
  mime: string;
  extra: string;
}

export function parseProtocolInfo(s: string | undefined): ProtocolInfo | null {
  const p = (s ?? '').trim().split(':');
  if (p.length < 3) return null;
  return { protocol: p[0].trim().toLowerCase(), mime: p[2].trim().toLowerCase(), extra: p.slice(3).join(':').trim() };
}

/** The Sink list of GetProtocolInfo; commas inside an entry are escaped with a backslash. */
export function parseProtocolList(s: string | undefined): ProtocolInfo[] {
  return (s ?? '')
    .split(/(?<!\\),/)
    .map(parseProtocolInfo)
    .filter((p): p is ProtocolInfo => p !== null);
}

export const isHttpGet = (p: ProtocolInfo) => p.protocol === 'http-get' || p.protocol === '*';
