import { createFileServer } from '../fileServer';
import type { NativePageEvent, NativeServer } from '../native';
import { pageCodeFrom, tokenFrom, urlFileName } from '../urls';

type Published = Parameters<NativeServer['publish']>[0];

function setup(ip: string | null = '192.168.1.20') {
  const state = {
    ip,
    published: new Map<string, Published>(),
    tokens: [] as string[],
    stops: 0,
    sent: [] as string[],
    page: 0,
    code: '',
    html: [] as (string | null)[],
    pageClosed: 0,
    /** What `check` finds; null = the port cannot be opened. */
    port: 8090 as number | null,
    checks: 0,
    portEvent: (_: { port: number }) => {},
    fetch: (_: { id: string; bytesSent: number; done: boolean }) => {},
    pageEvent: (_: NativePageEvent) => {},
  };
  const native: NativeServer = {
    lanIp: () => state.ip,
    start: async (token) => {
      state.tokens.push(token);
      return state.ip ? { ip: state.ip, port: 8090 } : null;
    },
    check: async () => ((state.checks += 1), state.port),
    stop: async () => ((state.stops += 1), true),
    publish: (f) => void state.published.set(f.id, f),
    unpublish: (id) => void state.published.delete(id),
    openPage: (id, code, html, busyHtml) => {
      state.html = [html, busyHtml];
      state.page = id;
      state.code = code;
    },
    sendToPage: (json) => void state.sent.push(json),
    closePage: () => void (state.pageClosed += 1),
    addListener: (event: string, listener: never) => {
      if (event === 'onFetch') state.fetch = listener;
      else if (event === 'onPort') state.portEvent = listener;
      else state.pageEvent = listener;
      return { remove: () => {} };
    },
  };
  let seed = 0;
  const server = createFileServer(native, (n) => new Uint8Array(n).fill(++seed));
  return { server, state };
}

const movie = { mime: 'video/mp4', fileName: 'Kỳ nghỉ & biển.MP4', body: { uri: 'content://media/1', sizeBytes: 5e9 } };

describe('links', () => {
  it('a token is 32 hex digits and needs 16 bytes', () => {
    expect(tokenFrom(new Uint8Array(16).fill(10))).toBe('0a'.repeat(16));
    expect(() => tokenFrom(new Uint8Array(8))).toThrow();
  });

  it.each([
    ['Kỳ nghỉ & biển.MP4', 'video/mp4', 'Ky-nghi-bien.mp4'],
    ['Đà Lạt.jpg', 'image/jpeg', 'da-Lat.jpg'],
    ['日本語.mp3', 'audio/mpeg', 'media.mp3'],
    ['../../etc/passwd', 'video/mp4', 'etc-passwd.mp4'],
    ['IMG_0001', 'image/jpeg', 'IMG_0001.jpg'],
    ['a?b#c%20.mkv', 'video/x-matroska', 'a-b-c-20.mkv'],
    [`${'x'.repeat(200)}.mp4`, 'video/mp4', `${'x'.repeat(60)}.mp4`],
    ['', 'application/x-odd', 'media.bin'],
  ])('%s → %s', (name, mime, expected) => expect(urlFileName(name, mime)).toBe(expected));
});

it('the page code: 4 characters nobody mixes up, evenly spread', () => {
  let n = 0;
  const bytes = (count: number) => Uint8Array.from({ length: count }, () => n++ % 256);
  const letters = new Map<string, number>();
  for (let i = 0; i < 620; i++) {
    const code = pageCodeFrom(bytes);
    expect(code).toMatch(/^[a-hjkmnp-z2-9]{4}$/);
    for (const c of code) letters.set(c, (letters.get(c) ?? 0) + 1);
  }
  expect(letters.size).toBe(31);
});

describe('file server', () => {
  it('rejects with noWifi and can start later', async () => {
    const { server, state } = setup(null);
    await expect(server.start()).rejects.toMatchObject({ code: 'noWifi' });
    expect(server.info()).toBeNull();
    state.ip = '10.0.0.5';
    expect((await server.start()).ip).toBe('10.0.0.5');
  });

  it('starting twice keeps the token; another network gets a new one and forgets the links', async () => {
    const { server, state } = setup();
    const [a, b] = await Promise.all([server.start(), server.start()]);
    expect(a).toBe(b);
    expect(state.tokens).toHaveLength(1);
    server.publish(movie);
    state.ip = '192.168.7.2';
    const c = await server.start();
    expect(c.baseUrl).not.toBe(a.baseUrl);
    expect(state.tokens).toHaveLength(2);
  });

  it('the Wi-Fi was away for a moment: the same links, after the port was asked for', async () => {
    const { server, state } = setup();
    const a = await server.start();
    const url = server.publish(movie);
    state.ip = null;
    await expect(server.start()).rejects.toMatchObject({ code: 'noWifi' });
    expect(server.info()).toBe(a);
    state.ip = '192.168.1.20';
    expect(await server.start()).toBe(a);
    expect(state.checks).toBe(1);
    expect(state.tokens).toHaveLength(1);
    expect(state.published.size).toBe(1);
    const seen: string[] = [];
    server.onFetch((e) => seen.push(e.url));
    state.fetch({ id: '1', bytesSent: 1, done: false });
    expect(seen).toEqual([url]);
  });

  it('the port cannot be opened again: a new server, a new token', async () => {
    const { server, state } = setup();
    const a = await server.start();
    state.port = null;
    const b = await server.start();
    expect(state.tokens).toHaveLength(2);
    expect(b.baseUrl).not.toBe(a.baseUrl);
  });

  it.each(['asked', 'told'])('the port was taken meanwhile (%s): new links, and the page of the TV browser is over', async (how) => {
    const { server, state } = setup();
    const a = await server.start();
    const old = server.publish(movie);
    const page = server.openPage('<html>');
    const closed = jest.fn();
    page.subscribe({ onOpen: () => {}, onMessage: () => {}, onClose: closed });
    state.pageEvent({ page: 1, type: 'open', ip: '192.168.1.40' });
    state.port = 8091;
    if (how === 'told') state.portEvent({ port: 8091 });
    const b = await server.start();
    expect(b).toMatchObject({ ip: a.ip, port: 8091 });
    expect(b.baseUrl).toBe(a.baseUrl.replace(':8090/', ':8091/'));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(state.pageClosed).toBe(1);
    expect(server.publish(movie)).toContain(':8091/');
    server.unpublish(old);
    expect([...state.published.keys()]).toEqual(['2']);
    expect(server.openPage('<html>').url).toContain(':8091/');
  });

  it('publishes, reports what the TV read by link, and unpublishes', async () => {
    const { server, state } = setup();
    expect(() => server.publish(movie)).toThrow();
    const { baseUrl } = await server.start();
    const url = server.publish(movie);
    expect(url).toBe(`${baseUrl}/1/Ky-nghi-bien.mp4`);
    expect(state.published.get('1')).toEqual({ id: '1', mime: 'video/mp4', uri: 'content://media/1', sizeBytes: 5e9, headers: {} });
    expect(server.publish(movie)).not.toBe(url);

    const seen: unknown[] = [];
    const off = server.onFetch((e) => seen.push([e.url, e.bytesSent, e.done]));
    state.fetch({ id: '1', bytesSent: 4096, done: false });
    server.unpublish(url);
    state.fetch({ id: '1', bytesSent: 9999, done: true });
    off();
    state.fetch({ id: '2', bytesSent: 1, done: true });
    expect(seen).toEqual([[url, 4096, false]]);
    expect([...state.published.keys()]).toEqual(['2']);
  });

  it('stop forgets everything, and stop then start runs in that order', async () => {
    const { server, state } = setup();
    const first = await server.start();
    const stopped = server.stop();
    const second = await server.start();
    await stopped;
    expect(state.stops).toBe(1);
    expect(second.baseUrl).not.toBe(first.baseUrl);
    await server.stop();
    await server.stop();
    expect(state.stops).toBe(2);
    expect(server.info()).toBeNull();
  });
});

describe('page in a TV browser', () => {
  const listen = () => {
    const log: unknown[] = [];
    return { log, handlers: { onOpen: (ip: string) => void log.push(`open ${ip}`), onClose: () => void log.push('close'), onMessage: (m: unknown) => void log.push(m) } };
  };

  it('passes messages both ways and drops what is not JSON', async () => {
    const { server, state } = setup();
    await server.start();
    const page = server.openPage('<html>');
    expect(state.html).toEqual(['<html>', null]);
    expect(page.url).toBe(`http://192.168.1.20:8090/${state.code}`);
    const { log, handlers } = listen();
    page.subscribe(handlers);
    state.pageEvent({ page: 1, type: 'open', ip: '192.168.1.40' });
    state.pageEvent({ page: 1, type: 'message', json: '{"ev":"ready"}' });
    state.pageEvent({ page: 1, type: 'message', json: 'nope' });
    page.send({ c: 'load' });
    expect(log).toEqual(['open 192.168.1.40', { ev: 'ready' }]);
    expect(state.sent).toEqual(['{"c":"load"}']);
    page.close();
    page.close();
    page.send({ c: 'late' });
    expect(log).toEqual(['open 192.168.1.40', { ev: 'ready' }, 'close']);
    expect(state.pageClosed).toBe(1);
    expect(state.sent).toHaveLength(1);
  });

  it('a second page ends the first; late events of the first do not reach the second', async () => {
    const { server, state } = setup();
    await server.start();
    const a = listen();
    const b = listen();
    server.openPage('1').subscribe(a.handlers);
    state.pageEvent({ page: 1, type: 'open', ip: 'x' });
    server.openPage('2', 'busy').subscribe(b.handlers);
    expect(state.html).toEqual(['2', 'busy']);
    state.pageEvent({ page: 1, type: 'close' });
    state.pageEvent({ page: 2, type: 'open', ip: 'x' });
    await server.stop();
    expect(a.log).toEqual(['open x', 'close']);
    expect(b.log).toEqual(['open x', 'close']);
  });
});
