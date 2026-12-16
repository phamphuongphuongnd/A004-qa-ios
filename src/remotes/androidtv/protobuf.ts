/** The few protobuf rules Android TV Remote v2 needs (protobuf.dev/programming-guides/encoding). */
import { concat, utf8 } from '../link/bytes';

export type Field = readonly [number: number, value: number | boolean | string | Uint8Array];

function varint(value: number): number[] {
  const out: number[] = [];
  let v = value;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return out;
}

export function message(...fields: Field[]): Uint8Array {
  return concat(
    ...fields.map(([no, value]) => {
      if (typeof value === 'number' || typeof value === 'boolean') return Uint8Array.from([...varint(no * 8), ...varint(Number(value))]);
      const bytes = typeof value === 'string' ? utf8(value) : value;
      return concat(Uint8Array.from([...varint(no * 8 + 2), ...varint(bytes.length)]), bytes);
    }),
  );
}

/** With the length in front, as both ports expect. */
export const framed = (bytes: Uint8Array): Uint8Array => concat(Uint8Array.from(varint(bytes.length)), bytes);

function readVarint(b: Uint8Array, at: number): { value: number; next: number } | null {
  let value = 0;
  for (let i = 0; i < 10; i++) {
    const byte = b[at + i];
    if (byte === undefined) return null;
    // Above 2^53 digits are lost: only negative numbers are that long, and nothing here reads one.
    value += (byte & 0x7f) * 2 ** (7 * i);
    if (byte < 0x80) return { value, next: at + i + 1 };
  }
  throw new Error('bad varint');
}

/** A decoded message; the last value wins, unknown fields are kept and ignored. */
export class Fields {
  private readonly values = new Map<number, number | Uint8Array>();
  constructor(b: Uint8Array) {
    let at = 0;
    while (at < b.length) {
      const key = must(readVarint(b, at));
      at = key.next;
      const type = key.value & 7;
      const no = Math.floor(key.value / 8);
      if (type === 0) {
        const v = must(readVarint(b, at));
        this.values.set(no, v.value);
        at = v.next;
      } else {
        const size = type === 2 ? must(readVarint(b, at)) : { value: type === 1 ? 8 : 4, next: at };
        if (type !== 1 && type !== 2 && type !== 5) throw new Error('bad wire type');
        at = size.next + size.value;
        if (at > b.length) throw new Error('cut short');
        this.values.set(no, b.subarray(size.next, at));
      }
    }
  }
  has(no: number): boolean {
    return this.values.has(no);
  }
  int(no: number): number {
    const v = this.values.get(no);
    return typeof v === 'number' ? v : 0;
  }
  bytes(no: number): Uint8Array {
    const v = this.values.get(no);
    return v instanceof Uint8Array ? v : new Uint8Array(0);
  }
  text(no: number): string {
    return new TextDecoder().decode(this.bytes(no));
  }
  sub(no: number): Fields {
    return new Fields(this.bytes(no));
  }
}
function must<T>(v: T | null): T {
  if (v === null) throw new Error('cut short');
  return v;
}

const MAX_FRAME = 1024 * 1024;
/** Cuts a stream into messages. */
export class Deframer {
  private left: Uint8Array = new Uint8Array(0);
  push(more: Uint8Array): Uint8Array[] {
    let b = this.left.length ? concat(this.left, more) : more;
    const out: Uint8Array[] = [];
    for (;;) {
      const size = readVarint(b, 0);
      if (!size) break;
      if (size.value > MAX_FRAME) throw new Error('too large');
      if (b.length < size.next + size.value) break;
      out.push(b.slice(size.next, size.next + size.value));
      b = b.subarray(size.next + size.value);
    }
    this.left = b.slice();
    return out;
  }
}
