import { parseSsdp } from '@/net/upnp/ssdp';
import { kodi, utf8 } from '@/net/upnp/testing';

import type { TargetDevice } from '../../types';
import { DlnaProvider } from '../provider';
import { createLab } from '../testing';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function setup() {
  const lab = createLab();
  return { lab, provider: new DlnaProvider(() => lab.net, () => lab.http) };
}

it('says why there is nothing to find', async () => {
  const { lab, provider } = setup();
  expect(await provider.availability()).toBe('ready');
  lab.net.localNetworkAllowed = async () => false;
  expect(await provider.availability()).toBe('needsPermission');
  lab.setWifi({ connected: false });
  expect(await provider.availability()).toBe('noWifi');
  expect(await new DlnaProvider(() => ({ ...lab.net, ssdpAvailable: false }), () => lab.http).availability()).toBe('notOnThisPhone');
});

it('lists renderers once each and leaves everything else alone', async () => {
  const { lab, provider } = setup();
  lab.addTv({ name: 'Bedroom' });
  const asked: string[] = [];
  const http = lab.http;
  lab.http = (r) => {
    asked.push(r.url);
    return r.url.includes(':1457') ? Promise.resolve({ status: 200, body: utf8(kodi('server')) }) : http(r);
  };
  const search = lab.net.ssdpSearch;
  lab.net.ssdpSearch = async (t, onAnswer, signal) => {
    const say = (loc: string, st: string) => {
      const a = parseSsdp(`HTTP/1.1 200 OK\r\nLOCATION: ${loc}\r\nST: ${st}\r\n\r\n`, '192.168.1.60');
      if (a) onAnswer(a);
    };
    say('http://192.168.1.60/nas.xml', 'urn:schemas-upnp-org:device:MediaServer:1');
    say('http://192.168.1.50:1457/DeviceDescription.xml', t[0]);
    const again = search(t, onAnswer, signal);
    await Promise.all([again, search(t, onAnswer, signal)]);
  };
  const stop = new AbortController();
  const found: TargetDevice[] = [];
  const done = provider.discover((d) => found.push(d), stop.signal);
  await jest.advanceTimersByTimeAsync(500);
  stop.abort();
  await done;
  expect(found).toEqual([
    { id: 'uuid:00000000-aaaa-bbbb-cccc-000000000001', kind: 'dlna', name: 'Bedroom', brand: 'Mock', model: 'M1', ip: '192.168.1.50', descriptionUrl: 'http://192.168.1.50:2047/' },
  ]);
  expect(asked.filter((u) => u.includes('192.168.1.60'))).toEqual([]);
});

it('still takes an answer that comes 5 seconds late, from a TV that then needs as long to describe itself', async () => {
  const { lab, provider } = setup();
  lab.addTv({ name: 'Slow' });
  const { ssdpSearch } = lab.net;
  lab.net.ssdpSearch = (t, onAnswer, signal) => ssdpSearch(t, (a) => setTimeout(() => onAnswer(a), 5_000), signal);
  const http = lab.http;
  lab.http = async (r) => {
    if (r.timeoutMs < 6_000) throw new Error('timeout');
    await new Promise((ok) => setTimeout(ok, 4_900));
    return http(r);
  };
  const stop = new AbortController();
  const found: TargetDevice[] = [];
  const done = provider.discover((d) => found.push(d), stop.signal);
  await jest.advanceTimersByTimeAsync(4_900);
  expect(found).toEqual([]);
  await jest.advanceTimersByTimeAsync(5_100);
  stop.abort();
  await done;
  expect(found.map((d) => d.name)).toEqual(['Slow']);
});

describe('remembered TVs, when no multicast question arrives', () => {
  const known = (id: string, host = '192.168.1.50:2047'): TargetDevice => ({ id, kind: 'dlna', name: 'Old name', ip: host.split(':')[0], descriptionUrl: `http://${host}/` });
  function deaf() {
    const s = setup();
    s.lab.net.ssdpSearch = (_t, _a, signal) => new Promise((r) => signal.addEventListener('abort', () => r()));
    const stop = new AbortController();
    const found: TargetDevice[] = [];
    const search = (...tvs: TargetDevice[]) => s.provider.discover((d) => found.push(d), stop.signal, tvs);
    return { ...s, stop, found, search };
  }

  it('finds them where they were, once', async () => {
    const { lab, stop, found, search } = deaf();
    lab.addTv({ udn: 'uuid:mine', name: 'Living room' });
    const done = search(known('uuid:mine'), { id: 'cast1', kind: 'cast', name: 'Cast' });
    await jest.advanceTimersByTimeAsync(10_000);
    stop.abort();
    await done;
    expect(found).toEqual([expect.objectContaining({ id: 'uuid:mine', name: 'Living room', ip: '192.168.1.50' })]);
  });
  it('finds one that is switched on during the search', async () => {
    const { lab, stop, found, search } = deaf();
    const done = search(known('uuid:mine'));
    await jest.advanceTimersByTimeAsync(4_000);
    expect(found).toEqual([]);
    lab.addTv({ udn: 'uuid:mine' });
    await jest.advanceTimersByTimeAsync(3_000);
    expect(found).toHaveLength(1);
    stop.abort();
    await done;
  });
  it('does not take a stranger at the old address for it, and stops asking when the search ends', async () => {
    const { lab, stop, found, search } = deaf();
    lab.addTv({ udn: 'uuid:stranger' });
    const http = jest.fn(lab.http);
    lab.http = http;
    const done = search(known('uuid:mine'));
    await jest.advanceTimersByTimeAsync(7_000);
    stop.abort();
    await done;
    const n = http.mock.calls.length;
    expect(n).toBe(3);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(http).toHaveBeenCalledTimes(n);
    expect(found).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });
  it('connects to one whose port changed by asking its address', async () => {
    const { lab, provider } = deaf();
    lab.addTv({ udn: 'uuid:mine' }, '192.168.1.50:9999');
    const connecting = provider.connect(known('uuid:mine'), new AbortController().signal);
    await jest.advanceTimersByTimeAsync(7_000);
    const session = await connecting;
    expect(session.device.descriptionUrl).toBe('http://192.168.1.50:9999/');
    await session.end();
  });
});

it('finds a TV by address, or says there is none', async () => {
  const { lab, provider } = setup();
  lab.addTv();
  const yes = provider.probe('192.168.1.50', new AbortController().signal);
  const no = provider.probe('192.168.1.99', new AbortController().signal);
  await jest.advanceTimersByTimeAsync(7000);
  expect((await yes)?.name).toBe('Mock TV');
  expect(await no).toBeNull();
});

it('reconnects to a remembered TV that moved, not to a stranger at the old address', async () => {
  const { lab, provider } = setup();
  lab.addTv({ udn: 'uuid:stranger' });
  lab.addTv({ udn: 'uuid:mine' }, '192.168.1.51:9000');
  const connecting = provider.connect({ id: 'uuid:mine', kind: 'dlna', name: 'Mine', descriptionUrl: 'http://192.168.1.50:2047/' }, new AbortController().signal);
  await jest.advanceTimersByTimeAsync(5000);
  const session = await connecting;
  expect(session.device).toMatchObject({ ip: '192.168.1.51', descriptionUrl: 'http://192.168.1.51:9000/' });
  await session.end();
});

it('cannot connect to a TV that is off', async () => {
  const { provider } = setup();
  const p = expect(
    provider.connect({ id: 'uuid:x', kind: 'dlna', name: 'x', descriptionUrl: 'http://192.168.1.50:1/' }, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'unreachable' });
  await jest.advanceTimersByTimeAsync(7000);
  await p;
});
