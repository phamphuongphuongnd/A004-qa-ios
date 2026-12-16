/** zlib (RFC 1950 / 1951) for the subtitle blocks older MKV files compress: a few hundred bytes each, so size over speed. */
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
/** A damaged block must not fill the memory. */
const MAX_OUT = 4 * 1024 * 1024;

interface Codes {
  counts: number[];
  symbols: number[];
}

function codes(lengths: number[]): Codes {
  const counts = new Array<number>(16).fill(0);
  for (const l of lengths) counts[l]!++;
  counts[0] = 0;
  const offsets = [0, 0];
  for (let i = 1; i < 15; i++) offsets[i + 1] = offsets[i]! + counts[i]!;
  const symbols: number[] = [];
  lengths.forEach((l, symbol) => {
    if (l) symbols[offsets[l]!++] = symbol;
  });
  return { counts, symbols };
}

export function inflate(input: Uint8Array): Uint8Array {
  let at = 2; // zlib header
  let bitBuffer = 0;
  let bitCount = 0;
  const out: number[] = [];
  const bits = (n: number) => {
    while (bitCount < n) {
      if (at >= input.length) throw new Error('zlib: cut off');
      bitBuffer |= input[at++]! << bitCount;
      bitCount += 8;
    }
    const v = bitBuffer & ((1 << n) - 1);
    bitBuffer >>>= n;
    bitCount -= n;
    return v;
  };
  const symbol = ({ counts, symbols }: Codes) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length++) {
      code |= bits(1);
      const count = counts[length]!;
      if (code - count < first) return symbols[index + code - first]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('zlib: bad code');
  };
  for (let final = 0; !final; ) {
    final = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuffer = bitCount = 0;
      const length = input[at]! | (input[at + 1]! << 8);
      at += 4;
      if (at + length > input.length) throw new Error('zlib: cut off');
      for (const end = at + length; at < end; at++) out.push(input[at]!);
      continue;
    }
    if (type === 3) throw new Error('zlib: bad block');
    let lengths: number[];
    let literals = 288;
    if (type === 1) {
      lengths = Array.from({ length: 318 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : i < 288 ? 8 : 5));
    } else {
      literals = bits(5) + 257;
      const total = literals + bits(5) + 1;
      const order = new Array<number>(19).fill(0);
      for (let i = 0, n = bits(4) + 4; i < n; i++) order[ORDER[i]!] = bits(3);
      const table = codes(order);
      lengths = [];
      while (lengths.length < total) {
        const s = symbol(table);
        if (s < 16) lengths.push(s);
        else {
          const value = s === 16 ? lengths[lengths.length - 1]! : 0;
          for (let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); n > 0; n--) lengths.push(value);
        }
      }
    }
    const literal = codes(lengths.slice(0, literals));
    const distance = codes(lengths.slice(literals));
    for (let s = symbol(literal); s !== 256; s = symbol(literal)) {
      if (out.length > MAX_OUT) throw new Error('zlib: too long');
      if (s < 256) {
        out.push(s);
        continue;
      }
      const length = LENGTH_BASE[s - 257]! + bits(LENGTH_EXTRA[s - 257]!);
      const d = symbol(distance);
      const back = DISTANCE_BASE[d]! + bits(d < 4 ? 0 : (d >> 1) - 1);
      if (back > out.length) throw new Error('zlib: bad distance');
      for (let i = 0; i < length; i++) out.push(out[out.length - back]!);
    }
  }
  return Uint8Array.from(out);
}
