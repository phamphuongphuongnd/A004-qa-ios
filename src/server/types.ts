/**
 * The phone's LAN server (docs/adr/0001, product.md §3.12): bound to the Wi-Fi address, every path under a random
 * per-session token, Range support, only files published here are readable. Native side: modules/tvbeam-server (lane L1).
 * Targets use this contract only. Owner: coordinator.
 */
export type ServedBody =
  /** content:// · ph:// · file:// · http:// (media server, streamed through) · smb:// */
  | { uri: string; sizeBytes?: number }
  /** Small text kept in memory: WebVTT, the browser page. */
  | { text: string };

export interface ServedFile {
  mime: string;
  body: ServedBody;
  /** Used for the last path segment: some TVs decide by extension ("movie.mp4"). */
  fileName: string;
  /** DLNA transferMode / contentFeatures. CORS is always sent (Cast drops subtitles without it, with no error). */
  headers?: Record<string, string>;
}

export interface ServerInfo {
  ip: string;
  port: number;
  /** `http://192.168.1.20:8735/<token>` */
  baseUrl: string;
}

/** How far the TV has read: proves it is really loading (E-09 "TV is black"). */
export interface FetchEvent {
  url: string;
  bytesSent: number;
  at: number;
  done: boolean;
}

/** Two-way link with the page opened in a TV's web browser (S-11). One page at a time. */
export interface PageChannel {
  /**
   * The short address people type: `http://192.168.1.24:8090/k7mq` (product.md S-11). The 4 characters are random per
   * session (no 0/o, 1/l/i), and wrong guesses are slowed down; port 8090 unless it is taken.
   */
  url: string;
  send(message: object): void;
  subscribe(handlers: { onMessage(message: unknown): void; onOpen(ip: string): void; onClose(): void }): () => void;
  close(): void;
}

export interface FileServer {
  /** Idempotent. Rejects with `noWifi` when there is no LAN address. */
  start(): Promise<ServerInfo>;
  info(): ServerInfo | null;
  /** Returns the URL. Publishing is per session: `stop()` forgets everything and the token. */
  publish(file: ServedFile): string;
  unpublish(url: string): void;
  onFetch(listener: (event: FetchEvent) => void): () => void;
  /** `busyHtml`: what a second screen gets while the first is connected. */
  openPage(html: string, busyHtml?: string): PageChannel;
  stop(): Promise<void>;
}
