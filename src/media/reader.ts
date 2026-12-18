/** Random access to any item's bytes (modules/tvbeam-server, `TvbeamFiles`): nothing in src/media loads a whole film. */
import { requireNativeModule } from 'expo';

export interface ByteReader {
  /** -1 when the provider does not know. */
  readonly size: number;
  /** Fewer bytes than asked = the end of the file. */
  read(position: number, length: number): Promise<Uint8Array>;
}

export interface NativeFiles {
  open(uri: string): Promise<{ id: number; size: number }>;
  read(id: number, position: number, length: number): Promise<Uint8Array>;
  close(id: number): Promise<void>;
  /** A JPEG in the cache, inside width × height, upright, `turn` degrees clockwise more. */
  renderPhoto(uri: string, name: string, width: number, height: number, turn: number): Promise<{ uri: string; width: number; height: number }>;
}

export const nativeFiles = () => requireNativeModule<NativeFiles>('TvbeamFiles');

/**
 * Opens, works, always closes. Rejects with code `ERR_FILE_GONE` (moved, deleted, permission taken back: E-08) or
 * `ERR_FILE_READ` (network folder off: E-07).
 */
export async function withReader<T>(uri: string, work: (reader: ByteReader) => Promise<T>): Promise<T> {
  const files = nativeFiles();
  const { id, size } = await files.open(uri);
  try {
    return await work(withinSize(size, (position, length) => files.read(id, position, length)));
  } finally {
    void files.close(id);
  }
}

/**
 * Never asks for bytes past the end of a file of known size. Some media servers (Kodi) answer 416 to a Range that
 * runs past the end even when it starts inside, which reads as the end of the file: an index at the end (most phone
 * videos) was then never found and a good film was "unreadable".
 */
export function withinSize(size: number, read: ByteReader['read']): ByteReader {
  return {
    size,
    read: async (position, length) => {
      const left = size >= 0 ? Math.min(length, size - position) : length;
      return left > 0 ? read(position, left) : new Uint8Array(0);
    },
  };
}

export function memoryReader(bytes: Uint8Array): ByteReader {
  return { size: bytes.length, read: async (position, length) => bytes.subarray(position, position + length) };
}

/** Keeps the last piece read, so walking through headers one by one does not mean one native call for each. */
export class WindowReader {
  private start = 0;
  private window: Uint8Array = new Uint8Array(0);
  bytesRead = 0;

  constructor(
    private readonly reader: ByteReader,
    private readonly windowSize = 64 * 1024,
  ) {}

  get size() {
    return this.reader.size;
  }

  /** Shorter than asked only at the end of the file. Valid until the next call. */
  async get(position: number, length: number): Promise<Uint8Array> {
    const from = position - this.start;
    if (from >= 0 && from + length <= this.window.length) return this.window.subarray(from, from + length);
    this.window = await this.reader.read(position, Math.max(length, this.windowSize));
    this.start = position;
    this.bytesRead += this.window.length;
    return this.window.subarray(0, length);
  }
}

export const ascii = (b: Uint8Array, from: number, length: number) => {
  let s = '';
  for (let i = from; i < from + length && i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
};
export const u16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
export const u32 = (b: Uint8Array, at: number) => u16(b, at) * 65536 + u16(b, at + 2);
/** Exact up to 2^53: far beyond any file. */
export const u64 = (b: Uint8Array, at: number) => u32(b, at) * 4294967296 + u32(b, at + 4);
export const i32 = (b: Uint8Array, at: number) => u32(b, at) | 0;

/** At most `width` reads at a time, results in order. */
export async function mapLimited<T, R>(items: T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
  return results;
}
