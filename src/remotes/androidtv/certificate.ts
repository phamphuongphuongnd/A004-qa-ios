/** Reads what pairing needs from an X.509 certificate (DER): the RSA numbers and who the TV says it is. */
interface Node {
  tag: number;
  from: number;
  to: number;
}

function node(b: Uint8Array, at: number): Node {
  const tag = b[at];
  let size = b[at + 1];
  if (tag === undefined || size === undefined) throw new Error('bad certificate');
  let from = at + 2;
  if (size & 0x80) {
    const count = size & 0x7f;
    if (count > 4) throw new Error('bad certificate');
    size = 0;
    for (let i = 0; i < count; i++) size = size * 256 + (b[from + i] ?? 0);
    from += count;
  }
  if (from + size > b.length) throw new Error('bad certificate');
  return { tag, from, to: from + size };
}
function children(b: Uint8Array, parent: Node): Node[] {
  const out: Node[] = [];
  for (let at = parent.from; at < parent.to; ) {
    const n = node(b, at);
    out.push(n);
    at = n.to;
  }
  return out;
}
/** tbsCertificate from the serial number on: serial, algorithm, issuer, validity, subject, key. */
function body(der: Uint8Array): Node[] {
  const tbs = children(der, node(der, 0))[0];
  if (!tbs) throw new Error('bad certificate');
  const all = children(der, tbs);
  return all[0]?.tag === 0xa0 ? all.slice(1) : all;
}

export interface RsaNumbers {
  /** Big-endian, without leading zeros (Polo hashes them like that). */
  n: Uint8Array;
  e: Uint8Array;
}
export function rsaNumbers(der: Uint8Array): RsaNumbers {
  const key = body(der)[5];
  const bits = key && children(der, key)[1];
  if (!bits || bits.tag !== 0x03) throw new Error('bad certificate');
  const [n, e] = children(der, node(der, bits.from + 1));
  if (n?.tag !== 0x02 || e?.tag !== 0x02) throw new Error('not an RSA key');
  const number = (x: Node) => {
    let from = x.from;
    while (from < x.to - 1 && der[from] === 0) from++;
    return der.slice(from, x.to);
  };
  return { n: number(n), e: number(e) };
}

const NAME = 3;
const QUALIFIER = 46;
/** One text of the subject, by the last number of its type (2.5.4.x). */
function subjectPart(der: Uint8Array, part: number): string {
  const subject = body(der)[4];
  for (const set of subject ? children(der, subject) : []) {
    for (const pair of children(der, set)) {
      const [type, value] = children(der, pair);
      if (type && value && type.to - type.from === 3 && der[type.from] === 0x55 && der[type.from + 1] === 4 && der[type.from + 2] === part) {
        return new TextDecoder().decode(der.subarray(value.from, value.to));
      }
    }
  }
  return '';
}

/**
 * An Android TV writes who it is into its certificate: "atvremote/darcy/darcy/SHIELD Android TV/AA:BB:CC:DD:EE:FF", or the
 * model in a second field. null = not an Android TV.
 */
export function androidTvSubject(der: Uint8Array): { name: string; mac: string | null } | null {
  const parts = subjectPart(der, NAME).split('/');
  if (parts[0] !== 'atvremote') return null;
  const mac = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.exec(parts[parts.length - 1]!)?.[0].toLowerCase() ?? null;
  const other = subjectPart(der, QUALIFIER).split('/').pop() ?? '';
  return { name: (other || (parts.length > 2 ? parts[parts.length - 2]! : '')).trim(), mac };
}
