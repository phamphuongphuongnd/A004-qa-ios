import type { MediaItem } from '@/media/types';
import { createFileServer } from '@/server/fileServer';
import type { NativePageEvent, NativeServer } from '@/server/native';

import { TargetError, type LoadRequest, type TargetSession, type TargetState } from '../../types';
import type { PageItem, PageReport, PhoneMessage } from '../protocol';
import { browserDevice, BrowserProvider } from '../provider';

/** The TV's side: what page.ts does, without a browser. Takes every order and reports at once, unless told otherwise. */
class FakePage {
  item: PageItem | null = null;
  got: PhoneMessage[] = [];
  report: Partial<PageReport> = {};
  answers = true;
  fresh = true;
  private k = 0;
  private n = 0;
  constructor(private readonly tv: Tv, readonly id: string) {}

  open(ip = '192.168.1.40') {
    this.tv.current = this;
    this.tv.emit({ type: 'open', ip });
    this.say('hello');
    this.fresh = false;
  }
  say(t: 'hello' | 'now' = 'now', more: Partial<PageReport> = {}) {
    this.tv.emit({
      type: 'message',
      json: JSON.stringify({
        t, page: this.id, fresh: this.fresh, k: ++this.k, n: this.n, id: this.item?.id ?? 0, player: this.item ? 'playing' : 'idle', ms: 0, volume: 1,
        canVolume: true, muted: false, blocked: false, ...this.report, ...more,
      }),
    });
  }
  receive(m: PhoneMessage) {
    this.got.push(m);
    if (!this.answers) return;
    if (m.t === 'state' || m.t === 'load') this.item = m.item;
    if (m.t === 'stop') this.item = null;
    this.n = m.n;
    if (m.t !== 'end' && m.t !== 'replaced') this.say();
  }
  last<T extends PhoneMessage['t']>(t: T) {
    return this.got.filter((m) => m.t === t).at(-1) as Extract<PhoneMessage, { t: T }> | undefined;
  }
}

class Tv {
  current: FakePage | null = null;
  private listener: (e: NativePageEvent) => void = () => {};
  pageId = 0;
  closed = 0;
  html = '';
  native = {
    lanIp: () => '192.168.1.24',
    start: async () => ({ ip: '192.168.1.24', port: 8090 }),
    stop: async () => true,
    openPage: (id: number, _code: string, html: string) => void ((this.pageId = id), (this.html = html)),
    sendToPage: (json: string) => this.current?.receive(JSON.parse(json) as PhoneMessage),
    closePage: () => void (this.closed += 1),
    addListener: (event: string, listener: never) => {
      if (event === 'onPage') this.listener = listener;
      return { remove() {} };
    },
  } as unknown as NativeServer;
  emit(e: { type: 'open'; ip: string } | { type: 'message'; json: string } | { type: 'close' }) {
    this.listener({ page: this.pageId, ...e });
  }
  leave() {
    this.current = null;
    this.emit({ type: 'close' });
  }
}

const media = (kind: MediaItem['kind'], name = 'Family film 2025') => ({ key: name, kind, name, uri: `content://${name}` }) as unknown as MediaItem;
const film = (more: Partial<LoadRequest> = {}): LoadRequest => ({
  item: media('video'), url: 'http://192.168.1.24:8090/t/1/film.mp4', mime: 'video/mp4', title: 'Family film 2025', startMs: 0, durationMs: 60_000, ...more,
});
const photo = (url = 'http://192.168.1.24:8090/t/2/a.jpg'): LoadRequest => ({ item: media('photo', 'a.jpg'), url, mime: 'image/jpeg', title: 'a.jpg', startMs: 0 });

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const pass = async (ms: number) => {
  for (let t = 0; t < ms; t += 500) {
    jest.advanceTimersByTime(500);
    await flush();
  }
};

async function connect() {
  const tv = new Tv();
  const server = createFileServer(tv.native, (n) => new Uint8Array(n).fill(7));
  const provider = new BrowserProvider(() => server);
  const abort = new AbortController();
  const connecting = provider.connect(browserDevice, abort.signal);
  await flush();
  const page = new FakePage(tv, 'one');
  page.open();
  const session = await connecting;
  const states: TargetState[] = [];
  session.subscribe((s) => states.push(s));
  return { tv, server, provider, page, session, states };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('opening the link (S-11)', () => {
  it('shows the address at once and waits as long as it takes', async () => {
    const tv = new Tv();
    const server = createFileServer(tv.native, (n) => new Uint8Array(n).fill(7));
    const provider = new BrowserProvider(() => server);
    let session: TargetSession | undefined;
    void provider.connect(browserDevice, new AbortController().signal).then((s) => (session = s));
    await flush();
    expect(provider.link.get()).toEqual({ url: expect.stringMatching(/^http:\/\/192\.168\.1\.24:8090\/\w{4}$/), state: 'waiting', soundBlocked: false });
    expect(tv.html).toContain('Ready. Pick something on your phone.');
    await pass(10 * 60_000);
    expect(session).toBeUndefined();
    new FakePage(tv, 'one').open();
    await flush();
    expect(session?.getState()).toMatchObject({ connection: 'connected', player: 'idle', volume: 1 });
    expect(provider.link.get()).toMatchObject({ state: 'connected', ip: '192.168.1.40' });
    expect(session?.device.ip).toBe('192.168.1.40');
    await session!.end();
  });

  it('"Cancel" closes the address', async () => {
    const tv = new Tv();
    const server = createFileServer(tv.native, (n) => new Uint8Array(n).fill(7));
    const provider = new BrowserProvider(() => server);
    const abort = new AbortController();
    const connecting = provider.connect(browserDevice, abort.signal);
    await flush();
    abort.abort();
    await expect(connecting).rejects.toBeInstanceOf(TargetError);
    expect(provider.link.get()).toBeNull();
    expect(tv.closed).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('finds nothing by itself', async () => {
    const abort = new AbortController();
    const found = jest.fn();
    const searching = new BrowserProvider(() => ({}) as never).discover(found, abort.signal);
    abort.abort();
    await searching;
    expect(found).not.toHaveBeenCalled();
  });
});

describe('playing', () => {
  it('load: the state is about the new item from the first moment, and resolves when the page has it', async () => {
    const { page, session, states } = await connect();
    await session.load(film({ startMs: 12_000, caption: { url: 'http://x/c.vtt', mime: 'text/vtt', style: { size: 'large', background: 'black' } }, rotation: 90 }));
    expect(states[0]).toMatchObject({ player: 'loading', positionMs: 12_000, durationMs: 60_000 });
    expect(page.last('load')?.item).toMatchObject({ kind: 'video', startMs: 12_000, rotation: 90, paused: false, caption: { url: 'http://x/c.vtt', style: { size: 'large' } } });
    expect(session.getState().player).toBe('playing');
    await session.end();
  });

  it('what the page still says about the item before is not believed', async () => {
    const { page, session } = await connect();
    await session.load(film());
    const old = page.item!.id;
    page.answers = false;
    const loading = session.load(film({ title: 'Second' }));
    page.say('now', { player: 'finished', ms: 60_000 });
    page.say('now', { id: old, player: 'failed', error: 'unsupported' });
    expect(session.getState()).toMatchObject({ player: 'loading', positionMs: 0, error: undefined });
    page.answers = true;
    page.receive({ ...page.last('load')! });
    await loading;
    page.say('now', { player: 'finished', ms: 60_000, dur: 60_000 });
    expect(session.getState()).toMatchObject({ player: 'finished', positionMs: 60_000 });
    await session.end();
  });

  it('a load replaced by the next one resolves quietly', async () => {
    const { page, session } = await connect();
    page.answers = false;
    const first = session.load(film());
    const second = session.load(photo());
    await expect(first).resolves.toBeUndefined();
    page.answers = true;
    page.receive(page.last('load')!);
    await expect(second).resolves.toBeUndefined();
    expect(page.item?.kind).toBe('photo');
    await session.end();
  });

  it('no answer: timeout, and the state says so', async () => {
    const { page, session } = await connect();
    page.answers = false;
    const loading = session.load(film());
    const failed = expect(loading).rejects.toMatchObject({ code: 'timeout' });
    // It is there, it only does not answer this one.
    for (let i = 0; i < 4; i++) {
      page.say('now', { n: 0 });
      await pass(4000);
    }
    await failed;
    expect(session.getState()).toMatchObject({ player: 'failed', error: 'timeout' });
    await session.end();
  });

  it('pause, play, seek, volume, mute, style, rotation, stop reach the page', async () => {
    const { page, session } = await connect();
    await session.load(film({ caption: { url: 'http://x/c.vtt', mime: 'text/vtt', style: { size: 'small', background: 'none' } } }));
    await session.pause();
    page.report = { player: 'paused', ms: 5000 };
    page.say();
    expect(session.getState()).toMatchObject({ player: 'paused', positionMs: 5000 });
    page.report = {};
    await session.play();
    page.report = { ms: 30_000 };
    await session.seek(30_000.4);
    expect(page.last('seek')?.ms).toBe(30_000);
    page.report = { volume: 0.35, ms: 30_000 };
    await session.setVolume(0.35);
    expect(page.last('volume')?.volume).toBe(0.35);
    await session.setMuted(true);
    await session.setSubtitleStyle!({ size: 'large', background: 'dim' });
    await session.setRotation!(180);
    expect(page.last('rotate')?.degrees).toBe(180);
    await session.stop();
    expect(page.item).toBeNull();
    expect(session.getState()).toMatchObject({ player: 'idle', positionMs: 0 });
    await expect(session.play()).rejects.toMatchObject({ code: 'refused' });
    await session.end();
  });

  it('subscribers hear a playing film every second, even when it stands still (E-09)', async () => {
    const { page, session, states } = await connect();
    await session.load(film());
    states.length = 0;
    for (let i = 0; i < 3; i++) page.say('now', { ms: 4000 });
    expect(states).toHaveLength(3);
    await session.end();
  });

  it('a browser that keeps its volume to itself', async () => {
    const { page, session } = await connect();
    page.report = { canVolume: false };
    page.say();
    expect(session.capabilities.volume).toBe(false);
    await expect(session.setVolume(0.5)).rejects.toMatchObject({ code: 'refused' });
    await session.end();
  });

  it('a file the browser cannot play', async () => {
    const { page, session } = await connect();
    await session.load(film());
    page.say('now', { player: 'failed', error: 'unsupported' });
    expect(session.getState()).toMatchObject({ player: 'failed', error: 'unsupported' });
    await session.end();
  });
});

describe('nobody has pressed "Start" yet', () => {
  it('is told, and is no failure', async () => {
    const { page, provider, session } = await connect();
    page.report = { blocked: true, muted: true };
    await session.load(film());
    expect(provider.link.get()?.soundBlocked).toBe(true);
    expect(session.getState()).toMatchObject({ player: 'playing', muted: true, error: undefined });
    page.report = {};
    page.say();
    expect(provider.link.get()?.soundBlocked).toBe(false);
    expect(session.getState().muted).toBe(false);
    await session.end();
  });

  it('music waits; a page reloaded meanwhile still wants to play it', async () => {
    const { tv, page, session } = await connect();
    page.report = { blocked: true, player: 'paused' };
    await session.load({ ...film(), item: media('audio') });
    expect(session.getState().player).toBe('paused');
    const again = new FakePage(tv, 'two');
    again.open();
    expect(again.last('state')?.item).toMatchObject({ kind: 'audio', paused: false });
    await session.end();
  });
});

describe('the page comes and goes (§3.7)', () => {
  it('reloaded: everything again, at the same place, without "Reconnecting"', async () => {
    const { tv, page, session, states } = await connect();
    await session.setVolume(0.4);
    await session.load(film({ rotation: 90 }));
    await session.pause();
    page.say('now', { player: 'paused', ms: 31_500, volume: 0.4 });
    states.length = 0;
    tv.leave();
    await pass(1000);
    const again = new FakePage(tv, 'two');
    again.report = { player: 'paused', ms: 31_500, volume: 0.4 };
    again.open();
    expect(again.got[0]).toMatchObject({ t: 'state', volume: 0.4, muted: false, item: { id: page.item!.id, startMs: 31_500, paused: true, rotation: 90 } });
    await pass(3000);
    expect(states.every((s) => s.connection === 'connected')).toBe(true);
    await session.end();
  });

  it('Wi-Fi gone: reconnecting, then back with what was asked for meanwhile', async () => {
    const { tv, page, session } = await connect();
    await session.load(film());
    tv.leave();
    await pass(3000);
    expect(session.getState().connection).toBe('reconnecting');
    const seeking = session.seek(40_000);
    page.report = { ms: 40_000 };
    page.open();
    await expect(seeking).resolves.toBeUndefined();
    expect(page.last('state')?.item?.startMs).toBe(40_000);
    expect(session.getState()).toMatchObject({ connection: 'connected', positionMs: 40_000 });
    await session.end();
  });

  it('Wi-Fi gone for 50 seconds: the page comes back and goes on', async () => {
    const { tv, page, session } = await connect();
    await session.load(film());
    tv.leave();
    await pass(50_000);
    expect(session.getState().connection).toBe('reconnecting');
    page.open();
    await pass(1000);
    expect(session.getState()).toMatchObject({ connection: 'connected' });
    expect(page.last('state')?.item).toBeTruthy();
    await session.end();
  });

  it('a TV switched off at the wall says nothing: reconnecting after 12 s, lost 60 s later', async () => {
    const { page, session } = await connect();
    await session.load(film());
    page.answers = false;
    await pass(10_000);
    expect(session.getState().connection).toBe('connected');
    await pass(3000);
    expect(session.getState().connection).toBe('reconnecting');
    await pass(58_000);
    expect(session.getState().connection).toBe('reconnecting');
    await pass(3000);
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'lost' });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('time asleep does not count', async () => {
    const { page, session } = await connect();
    await session.load(film());
    page.answers = false;
    await pass(5000);
    jest.setSystemTime(Date.now() + 10 * 60_000);
    await pass(5000);
    expect(session.getState().connection).toBe('connected');
    page.answers = true;
    await pass(6000);
    expect(session.getState().connection).toBe('connected');
    await session.end();
  });

  it('a page that only answers pings stays connected', async () => {
    const { session } = await connect();
    await pass(60_000);
    expect(session.getState().connection).toBe('connected');
    await session.end();
  });

  it('an older window of the same TV does not take the film back', async () => {
    const { tv, page, session } = await connect();
    await session.load(film());
    const newer = new FakePage(tv, 'two');
    newer.open();
    page.got = [];
    page.open(); // its browser reconnects by itself
    expect(page.got).toEqual([expect.objectContaining({ t: 'replaced', page: 'one' })]);
    newer.open();
    expect(newer.last('state')?.item).toMatchObject({ kind: 'video' });
    await session.end();
  });
});

describe('the end', () => {
  it('tells the page, closes it, leaves nothing running', async () => {
    const { tv, provider, page, session } = await connect();
    page.answers = false;
    const loading = session.load(film());
    const failed = expect(loading).rejects.toMatchObject({ code: 'unreachable' });
    await session.end();
    await session.end();
    await failed;
    expect(page.got.at(-1)?.t).toBe('end');
    expect(tv.closed).toBe(1);
    expect(provider.link.get()).toBeNull();
    expect(session.getState()).toMatchObject({ connection: 'ended', endReason: 'user' });
    expect(jest.getTimerCount()).toBe(0);
    await expect(session.load(film())).rejects.toMatchObject({ code: 'unreachable' });
  });
});

describe('what others on the Wi-Fi post', () => {
  it.each([null, 5, 'x', {}, { t: 'now' }, { t: 'now', page: 'one', k: 99, n: 99, id: 1, ms: 'x', player: 'playing' }, { t: 'now', page: 'one', k: 99, n: 99, id: 1, ms: 1, player: '<script>' }])(
    'is ignored: %j',
    async (message) => {
      const { tv, session } = await connect();
      await session.load(film());
      const before = session.getState();
      tv.emit({ type: 'message', json: JSON.stringify(message) });
      expect(session.getState()).toBe(before);
      await session.end();
    },
  );

  it('a file name goes out as it is: the page shows it as text', async () => {
    const { page, session } = await connect();
    const title = '<script>alert(1)</script>.mp4';
    await session.load(film({ title }));
    expect(page.last('load')?.item.title).toBe(title);
    await session.end();
  });
});
