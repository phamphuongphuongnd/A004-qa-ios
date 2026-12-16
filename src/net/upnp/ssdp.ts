import type { SsdpAnswer } from '../types';

export const ST_RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer:1';
export const ST_MEDIA_SERVER = 'urn:schemas-upnp-org:device:MediaServer:1';

/** An M-SEARCH answer (`HTTP/1.1 200 OK` + headers). Anything else, such as another phone's M-SEARCH, is null. */
export function parseSsdp(text: string, ip: string): SsdpAnswer | null {
  const lines = text.split(/\r?\n/);
  if (!/^HTTP\/1\.\d\s+200\b/i.test(lines[0] ?? '')) return null;
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!(name in headers)) headers[name] = line.slice(colon + 1).trim();
  }
  return { headers, ip };
}

/** `uuid:…` out of `uuid:…::urn:…`. */
export function usnToUdn(usn: string | undefined): string | undefined {
  return /^\s*(uuid:.+?)(?:::|\s*$)/i.exec(usn ?? '')?.[1];
}
