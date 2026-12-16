/**
 * URL pieces without `new URL()`: media servers hand out URLs that must reach them byte for byte (Kodi has `/%25/` in the
 * path), and the standard parser rewrites what it finds odd.
 */
const ABSOLUTE = /^(https?):\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?/i;

export interface UrlParts {
  origin: string;
  host: string;
  port: number;
}

export function urlParts(url: string): UrlParts | null {
  const m = ABSOLUTE.exec(url);
  if (!m) return null;
  const port = m[3] ? Number(m[3]) : m[1].toLowerCase() === 'https' ? 443 : 80;
  return port > 0 && port < 65536 ? { origin: m[0], host: m[2].toLowerCase(), port } : null;
}

export function resolveUrl(base: string, ref: string): string {
  const r = ref.trim();
  if (ABSOLUTE.test(r)) return r;
  const origin = urlParts(base)?.origin ?? '';
  if (r.startsWith('/')) return origin + r;
  const path = base.slice(origin.length).replace(/[?#].*$/, '');
  const dir = path.slice(0, path.lastIndexOf('/') + 1) || '/';
  const out: string[] = [];
  const [refPath, ...query] = r.split('?');
  for (const part of (dir + refPath).split('/').slice(1)) {
    if (part === '..') out.pop();
    else if (part !== '.') out.push(part);
  }
  return `${origin}/${out.join('/')}${query.length ? `?${query.join('?')}` : ''}`;
}

export function ipv4ToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p[0] * 2 ** 24 + p[1] * 2 ** 16 + p[2] * 2 ** 8 + p[3] : null;
}

/** IPv4 only: LAN media devices announce IPv4 addresses. Unknown prefix = /24, the home router default. */
export function sameSubnet(a: string, b: string, prefix = 24): boolean {
  const x = ipv4ToInt(a);
  const y = ipv4ToInt(b);
  if (x === null || y === null) return false;
  const size = 2 ** (32 - Math.min(32, Math.max(0, prefix)));
  return Math.floor(x / size) === Math.floor(y / size);
}
