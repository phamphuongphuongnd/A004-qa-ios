/**
 * Small tolerant XML reader for UPnP answers. TVs and NAS boxes send wrong encodings, stray bytes and bare `&`, so this
 * never throws on content: what cannot be read is simply missing. Entities are decoded here, once per level (a DIDL
 * document travels escaped inside a SOAP answer).
 */
import { XMLParser } from 'fast-xml-parser';

export type XmlNode = string | XmlElement;
export interface XmlElement {
  [name: string]: XmlNode | XmlNode[] | undefined;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  textNodeName: '#text',
  cdataPropName: '#cdata',
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  ignoreDeclaration: true,
  trimValues: true,
});

/** Windows-1252 bytes 0x80–0x9F; the rest equals Latin-1. */
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

function singleByte(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b >= 0x80 && b <= 0x9f ? CP1252[b - 0x80] : String.fromCharCode(b);
  return out;
}

function utf16(bytes: Uint8Array, little: boolean): string {
  let out = '';
  for (let i = 2; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode(little ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]);
  }
  return out;
}

function decodeWith(label: string, bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Valid UTF-8 wins over whatever the declaration says: mislabelled UTF-8 is more common than real Latin-1. */
export function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return utf16(bytes, true);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16(bytes, false);
  const utf8 = decodeWith('utf-8', bytes);
  if (utf8 !== null) return utf8;
  const declared = /encoding\s*=\s*["']([\w.:-]+)["']/i.exec(singleByte(bytes.subarray(0, 200)))?.[1].toLowerCase();
  const known = !declared || /^(utf-?8|iso-8859-1|latin-?1|us-ascii|windows-1252)$/.test(declared);
  return (known ? null : decodeWith(declared, bytes)) ?? singleByte(bytes);
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** One level of entities; anything unknown stays as written. */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return NAMED[name] ?? all;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** Safe in element text and in quoted attributes. Control characters are not allowed in XML 1.0: dropped. */
export function escapeXml(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The document as nested objects without namespace prefixes, or null when it is not XML at all. */
export function parseXml(text: string): XmlElement | null {
  const start = text.indexOf('<');
  if (start < 0) return null;
  try {
    const doc: unknown = parser.parse(text.slice(start).replace(/\u0000+$/, ''));
    return doc && typeof doc === 'object' ? (doc as XmlElement) : null;
  } catch {
    return null;
  }
}

export function children(node: XmlNode | undefined, name: string): XmlNode[] {
  if (!node || typeof node === 'string') return [];
  const v = node[name];
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

export function child(node: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  let at = node;
  for (const name of path) at = children(at, name)[0];
  return at;
}

export function textOf(node: XmlNode | undefined): string {
  if (node === undefined) return '';
  if (typeof node === 'string') return decodeEntities(node).trim();
  const cdata = children(node, '#cdata');
  if (cdata.length) return cdata.filter((c): c is string => typeof c === 'string').join('').trim();
  const t = node['#text'];
  return typeof t === 'string' ? decodeEntities(t).trim() : '';
}

/** Text of a direct child; '' when missing. */
export function childText(node: XmlNode | undefined, name: string): string {
  return textOf(child(node, name));
}

export function attr(node: XmlNode | undefined, name: string): string | undefined {
  if (!node || typeof node === 'string') return undefined;
  const v = node[`@${name}`];
  return typeof v === 'string' ? decodeEntities(v) : undefined;
}

/** Element names of a node (no attributes, no text). */
export function elementNames(node: XmlNode | undefined): string[] {
  if (!node || typeof node === 'string') return [];
  return Object.keys(node).filter((k) => !k.startsWith('@') && !k.startsWith('#'));
}
