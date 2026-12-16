/** `FileServer` (types.ts) on top of the native server: links, the session token and who listens. */
import type { NativeServer } from './native';
import type { FetchEvent, FileServer, PageChannel, ServedFile, ServerInfo } from './types';
import { pageCodeFrom, tokenFrom, urlFileName } from './urls';

export class NoWifiError extends Error {
  readonly code = 'noWifi';
  constructor() {
    super('noWifi');
    this.name = 'NoWifiError';
  }
}

type PageHandlers = Parameters<PageChannel['subscribe']>[0];
interface OpenPage {
  id: number;
  connected: boolean;
  handlers: Set<PageHandlers>;
}

export function createFileServer(native: NativeServer, randomBytes: (count: number) => Uint8Array): FileServer {
  let info: ServerInfo | null = null;
  let pageCode = '';
  let lastFile = 0;
  let lastPage = 0;
  let page: OpenPage | null = null;
  const urls = new Map<string, string>();
  const fetchListeners = new Set<(event: FetchEvent) => void>();
  /** start() and stop() run one after the other, in the order they were called. */
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const result = turn.then(work);
    turn = result.catch(() => undefined);
    return result;
  };

  native.addListener('onFetch', ({ id, bytesSent, done }) => {
    const url = urls.get(id);
    if (!url) return;
    const event: FetchEvent = { url, bytesSent, at: Date.now(), done };
    for (const listener of [...fetchListeners]) listener(event);
  });
  native.addListener('onPage', (event) => {
    if (!page || event.page !== page.id) return;
    if (event.type !== 'message') page.connected = event.type === 'open';
    let message: unknown;
    if (event.type === 'message') {
      try {
        message = JSON.parse(event.json);
      } catch {
        return; // not from our page
      }
    }
    for (const h of [...page.handlers]) {
      if (event.type === 'open') h.onOpen(event.ip);
      else if (event.type === 'close') h.onClose();
      else h.onMessage(message);
    }
  });

  /** The server or the page is going away: whoever listens hears it once, without waiting for the socket. */
  const dropPage = () => {
    const old = page;
    page = null;
    if (old?.connected) for (const h of [...old.handlers]) h.onClose();
  };
  const forget = () => {
    info = null;
    urls.clear();
    dropPage();
  };

  let token = '';
  const at = (ip: string, port: number): ServerInfo => ({ ip, port, baseUrl: `http://${ip}:${port}/${token}` });
  /** The address people typed on the TV is dead, so is the page. */
  const movedTo = (port: number) => {
    if (!info || port === info.port) return;
    info = at(info.ip, port);
    if (page) native.closePage();
    dropPage();
  };
  native.addListener('onPort', ({ port }) => movedTo(port));

  return {
    start: () =>
      inTurn(async () => {
        if (info) {
          const ip = native.lanIp();
          if (ip === null) throw new NoWifiError(); // the links may come back to life with the same address
          const port = ip === info.ip ? await native.check() : null;
          if (port !== null) {
            movedTo(port);
            return info;
          }
        }
        forget(); // another network: every old link is dead anyway
        token = tokenFrom(randomBytes(16));
        const started = await native.start(token);
        if (!started) throw new NoWifiError();
        pageCode = pageCodeFrom(randomBytes);
        info = at(started.ip, started.port);
        return info;
      }),

    info: () => info,

    publish(file: ServedFile) {
      if (!info) throw new Error('publish() before start()');
      const id = String(++lastFile);
      const { body } = file;
      native.publish({ id, mime: file.mime, headers: file.headers ?? {}, ...body });
      const url = `${info.baseUrl}/${id}/${urlFileName(file.fileName, file.mime)}`;
      urls.set(id, url);
      return url;
    },

    unpublish(url) {
      for (const [id, known] of urls) {
        if (known !== url) continue;
        urls.delete(id);
        native.unpublish(id);
      }
    },

    onFetch(listener) {
      fetchListeners.add(listener);
      return () => void fetchListeners.delete(listener);
    },

    openPage(html, busyHtml) {
      if (!info) throw new Error('openPage() before start()');
      dropPage();
      const mine: OpenPage = { id: ++lastPage, connected: false, handlers: new Set() };
      page = mine;
      native.openPage(mine.id, pageCode, html, busyHtml ?? null);
      return {
        url: `http://${info.ip}:${info.port}/${pageCode}`,
        send: (message) => {
          if (page === mine) native.sendToPage(JSON.stringify(message));
        },
        subscribe(handlers) {
          mine.handlers.add(handlers);
          return () => void mine.handlers.delete(handlers);
        },
        close() {
          if (page !== mine) return;
          native.closePage();
          dropPage();
        },
      };
    },

    stop: () =>
      inTurn(async () => {
        if (!info) return;
        forget();
        await native.stop();
      }),
  };
}
