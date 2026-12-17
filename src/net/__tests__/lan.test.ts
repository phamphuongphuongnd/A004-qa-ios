import { LanHttpError } from '../http';
import { createLanHttp, createLanNetwork } from '../lan';
import type { TVBeamNetNative } from '../native';

type Listener = (e: never) => void;

function fakeNative() {
  const listeners = new Map<string, Set<Listener>>();
  const jobs = new Map<number, { resolve(): void; reject(e: unknown): void }>();
  const calls: unknown[][] = [];
  let wifi: Record<string, unknown> = { connected: true, ip: '192.168.1.20', prefix: 24, networkId: 'a' };
  const job = (...call: unknown[]) => {
    calls.push(call);
    return new Promise<void>((resolve, reject) => jobs.set(call[1] as number, { resolve, reject }));
  };
  const native = {
    wifi: () => wifi,
    localNetworkAllowed: async () => true,
    addListener(name: string, fn: Listener) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)?.add(fn);
      return { remove: () => listeners.get(name)?.delete(fn) };
    },
    ssdpSearch: (...a: unknown[]) => job('ssdp', ...a),
    mdnsBrowse: (...a: unknown[]) => job('mdns', ...a),
    ssdpStop: (id: number) => (calls.push(['ssdpStop', id]), jobs.get(id)?.resolve()),
    mdnsStop: (id: number) => (calls.push(['mdnsStop', id]), jobs.get(id)?.resolve()),
    http: jest.fn<Promise<Uint8Array>, unknown[]>(),
    httpAbort: jest.fn(),
  };
  return {
    native: native as unknown as TVBeamNetNative,
    http: native.http,
    httpAbort: native.httpAbort,
    calls,
    jobs,
    setWifi: (w: Record<string, unknown>) => void (wifi = w),
    emit: (name: string, e: unknown) => listeners.get(name)?.forEach((fn) => fn(e as never)),
    count: (name: string) => listeners.get(name)?.size ?? 0,
  };
}

const answer = (loc: string) => `HTTP/1.1 200 OK\r\nLOCATION: ${loc}\r\n\r\n`;

describe('LanNetwork', () => {
  it('passes on whether the Wi-Fi has a password, and leaves it out when the phone does not know', async () => {
    const f = fakeNative();
    const net = createLanNetwork(f.native, true);
    expect(await net.wifi()).toEqual({ connected: true, ip: '192.168.1.20', prefix: 24, networkId: 'a' });
    expect((await net.wifi()).open).toBeUndefined();
    f.setWifi({ connected: true, ip: '192.168.1.20', prefix: 24, networkId: 'a', open: true });
    expect((await net.wifi()).open).toBe(true);
    const seen: (boolean | undefined)[] = [];
    net.onWifiChange((w) => seen.push(w.open));
    f.emit('onWifiChange', { connected: true, ip: '192.168.1.20', networkId: 'a', open: false });
    expect(seen).toEqual([false]);
  });
  it('searches until aborted, ignores other searches, then lets go of everything', async () => {
    const f = fakeNative();
    const stop = new AbortController();
    const seen: string[] = [];
    const done = createLanNetwork(f.native, true).ssdpSearch(['urn:x'], (a) => seen.push(a.headers.location), stop.signal);
    const id = f.calls[0][1] as number;
    expect(f.calls[0]).toEqual(['ssdp', id, ['urn:x'], null]);
    f.emit('onSsdp', { id, text: answer('http://a/'), ip: '1.2.3.4' });
    f.emit('onSsdp', { id: id + 1, text: answer('http://b/'), ip: '1.2.3.4' });
    f.emit('onSsdp', { id, text: 'garbage', ip: '1.2.3.4' });
    stop.abort();
    await done;
    expect(seen).toEqual(['http://a/']);
    expect(f.calls[1]).toEqual(['ssdpStop', id]);
    expect(f.count('onSsdp')).toBe(0);
  });
  it('passes a refusal on', async () => {
    const f = fakeNative();
    const done = createLanNetwork(f.native, true).ssdpSearch(['urn:x'], () => {}, new AbortController().signal);
    f.jobs.get(f.calls[0][1] as number)?.reject(Object.assign(new Error('x'), { code: 'ERR_LOCAL_NETWORK' }));
    await expect(done).rejects.toMatchObject({ code: 'ERR_LOCAL_NETWORK' });
    expect(f.count('onSsdp')).toBe(0);
  });
  it('never touches SSDP without the iOS entitlement, nor with a dead signal', async () => {
    const f = fakeNative();
    await createLanNetwork(f.native, false).ssdpSearch(['urn:x'], () => {}, new AbortController().signal);
    await createLanNetwork(f.native, true).ssdpSearch(['urn:x'], () => {}, AbortSignal.abort());
    expect(f.calls).toEqual([]);
  });
});

describe('LanHttp', () => {
  const req = { method: 'GET' as const, url: 'http://h/', timeoutMs: 1000 };
  afterEach(() => jest.useRealTimers());

  it('splits status and body', async () => {
    const f = fakeNative();
    f.http.mockResolvedValue(new Uint8Array([0x01, 0xf4, 65, 66]));
    expect(await createLanHttp(f.native)(req)).toEqual({ status: 500, body: new Uint8Array([65, 66]) });
  });
  it.each([
    ['ERR_REFUSED', 'refused'],
    ['ERR_TIMEOUT', 'timeout'],
    ['ERR_UNREACHABLE', 'unreachable'],
    ['ERR_SOMETHING', 'unreachable'],
  ])('%s -> %s', async (code, kind) => {
    const f = fakeNative();
    f.http.mockRejectedValue(Object.assign(new Error('x'), { code }));
    await expect(createLanHttp(f.native)(req)).rejects.toMatchObject({ name: 'LanHttpError', kind });
  });
  it('gives up after the deadline even if the native call hangs', async () => {
    jest.useFakeTimers();
    const f = fakeNative();
    f.http.mockReturnValue(new Promise(() => {}));
    const call = expect(createLanHttp(f.native)(req)).rejects.toEqual(expect.objectContaining({ kind: 'timeout' }));
    await jest.advanceTimersByTimeAsync(1000);
    await call;
    expect(f.httpAbort).toHaveBeenCalledTimes(1);
  });
  it('lets an answer in that waited while the app slept', async () => {
    jest.useFakeTimers();
    const f = fakeNative();
    let answerNow: (b: Uint8Array) => void = () => {};
    f.http.mockReturnValue(new Promise((r) => (answerNow = r)));
    const call = createLanHttp(f.native)(req);
    jest.setSystemTime(Date.now() + 60_000);
    await jest.advanceTimersByTimeAsync(1000); // the deadline fires, a minute late
    answerNow(new Uint8Array([0, 200, 65]));
    expect((await call).status).toBe(200);
    expect(f.httpAbort).not.toHaveBeenCalled();
  });
  it('aborts', async () => {
    const f = fakeNative();
    f.http.mockReturnValue(new Promise(() => {}));
    const stop = new AbortController();
    const call = createLanHttp(f.native)({ ...req, signal: stop.signal });
    stop.abort();
    await expect(call).rejects.toBeInstanceOf(LanHttpError);
    await expect(createLanHttp(f.native)({ ...req, signal: stop.signal })).rejects.toMatchObject({ kind: 'aborted' });
  });
});
