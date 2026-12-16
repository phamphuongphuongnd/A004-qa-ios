import { LanHttpError, type LanHttp } from '@/net/http';
import type { LanNetworkPlus } from '@/net/lan';
import { ST_MEDIA_SERVER } from '@/net/upnp/ssdp';
import { kodi, utf8 } from '@/net/upnp/testing';
import { decodeEntities, escapeXml } from '@/net/upnp/xml';

import { chooseRes, toMediaItem, type Place } from '../items';
import { MediaServers, type MediaServer } from '../mediaServers';

const UDN = 'uuid:66666666-7777-8888-9999-000000000000';
const URL_ = 'http://192.168.1.50:1457/DeviceDescription.xml';
const live = () => new AbortController().signal;
const KODI: MediaServer = { id: UDN, name: 'Living Room Kodi', descriptionUrl: URL_ };

/** A server that answers SOAP actions from a table; `asked` keeps the arguments. */
function setup(answer: (action: string, args: Record<string, string>) => string | number) {
  const asked: [string, Record<string, string>][] = [];
  const http: LanHttp = async ({ method, url, body = '' }) => {
    if (!url.startsWith('http://192.168.1.50:1457')) throw new LanHttpError('refused');
    if (method === 'GET') return { status: 200, body: utf8(kodi('server')) };
    const action = /<u:(\w+)/.exec(body)?.[1] ?? '';
    const args = Object.fromEntries([...body.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((m) => [m[1], decodeEntities(m[2])]));
    asked.push([action, args]);
    const r = answer(action, args);
    return typeof r === 'number' ? { status: r, body: utf8('') } : { status: r.includes('Fault>') ? 500 : 200, body: utf8(r) };
  };
  const net = {
    ssdpAvailable: true,
    wifi: async () => ({ connected: true, ip: '192.168.1.20', prefix: 24, networkId: 'h' }),
    localNetworkAllowed: async () => true,
    ssdpSearch: async (_t: string[], onAnswer: (a: { ip: string; headers: Record<string, string> }) => void, signal: AbortSignal) => {
      onAnswer({ ip: '192.168.1.99', headers: { location: 'http://192.168.1.99/other.xml', st: ST_MEDIA_SERVER, usn: `uuid:other::${ST_MEDIA_SERVER}` } });
      onAnswer({ ip: '192.168.1.50', headers: { location: URL_, st: ST_MEDIA_SERVER, usn: `${UDN}::${ST_MEDIA_SERVER}` } });
      await new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
    },
  } as unknown as LanNetworkPlus;
  return { servers: new MediaServers(() => net, () => http), asked };
}
const result = (didl: string, returned: number, total: number) =>
  `<Envelope><Body><BrowseResponse><Result>${escapeXml(`<DIDL-Lite>${didl}</DIDL-Lite>`)}</Result><NumberReturned>${returned}</NumberReturned><TotalMatches>${total}</TotalMatches></BrowseResponse></Body></Envelope>`;

const kodiAnswers = (action: string, a: Record<string, string>) => {
  if (action === 'GetSearchCapabilities') return kodi('searchcaps');
  if (a.BrowseFlag === 'BrowseMetadata') return a.ObjectID === 'gone' ? kodi('browse-missing') : kodi('browse-metadata');
  return kodi({ '0': 'browse-root', v: 'browse-videos', m: 'browse-music', p: 'browse-pictures' }[a.ObjectID] ?? 'browse-missing');
};

describe('Kodi', () => {
  it('is found, opened and browsed', async () => {
    const { servers } = setup(kodiAnswers);
    const stop = new AbortController();
    const found: MediaServer[] = [];
    const search = servers.discover((s) => (found.push(s), stop.abort()), stop.signal);
    await search;
    expect(found).toEqual([{ ...KODI, brand: 'XBMC Foundation', model: 'Kodi', ip: '192.168.1.50' }]);

    const b = await servers.open(found[0], live());
    expect(b.canSearch).toBe(false); // SearchCaps = upnp:class only
    expect((await b.list({ id: '0' })).folders.map((f) => f.name)).toEqual(['Music Library', 'Video Library']);

    const videos = await b.list({ id: 'v', name: 'Movies' });
    expect(videos.next).toBeNull();
    const clip = videos.items.find((i) => i.name === 'Kỳ nghỉ & biển');
    expect(clip).toMatchObject({ kind: 'video', source: 'mediaServer', sourceId: UDN, mime: 'video/mp4', folder: 'Movies' });
    expect(clip?.uri).toMatch(/^http:\/\/192\.168\.1\.50:1457\/%25\/.*%25e1%25bb/);
    expect(clip?.key.startsWith(`mediaServer:${UDN}/`)).toBe(true);
    expect((await b.list({ id: 'm' })).items[0]).toMatchObject({ kind: 'audio', name: 'music', artist: undefined });
    expect((await b.list({ id: 'p' })).items.map((i) => [i.kind, i.name])).toEqual([['photo', 'p1'], ['photo', 'p2'], ['photo', 'p3']]);
  });

  it('gives a saved item its new link, and null when it is gone or replaced', async () => {
    const { servers } = setup(kodiAnswers);
    const b = await servers.open(KODI, live());
    const clip = (await b.list({ id: 'v' })).items.find((i) => i.name === 'clip');
    if (!clip) throw new Error('no clip');
    const saved = { ...clip, uri: 'http://192.168.1.7:1111/%25/old/clip.mp4' };
    expect(await b.refresh(saved)).toEqual({ ...clip, modifiedAt: clip.modifiedAt }); // size and name kept: Kodi leaves them out here
    expect(await b.refresh({ ...saved, uri: 'http://192.168.1.7:1111/another.mp4' })).toBeNull();
    expect(await b.refresh({ ...saved, key: `mediaServer:${UDN}/gone` })).toBeNull();
    expect(await b.refresh({ ...saved, key: 'library:1' })).toBeNull();
  });

  it('is found again on a new port, without opening anybody else', async () => {
    const { servers } = setup(kodiAnswers);
    const b = await servers.open({ ...KODI, descriptionUrl: 'http://192.168.1.50:9999/old.xml' }, live());
    expect(b.server.descriptionUrl).toBe(URL_);
  });
});

it('a server that is off', async () => {
  jest.useFakeTimers();
  const { servers } = setup(kodiAnswers);
  const p = expect(servers.open({ ...KODI, id: 'uuid:off', descriptionUrl: 'http://192.168.1.51/' }, live())).rejects.toMatchObject({ name: 'SourceError', code: 'unreachable' });
  await jest.advanceTimersByTimeAsync(6000);
  await p;
  jest.useRealTimers();
});

describe('pages', () => {
  const item = (n: number) => `<item id="${n}"><dc:title>T${n}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:video/mp4:*">http://192.168.1.50/${n}</res></item>`;
  const many = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => item(from + i)).join('');

  it.each([['with a total', 230], ['without', 0]])('reads them all, %s', async (_n, total) => {
    const { servers, asked } = setup((a, x) => {
      if (a !== 'Browse') return 500;
      const s = Number(x.StartingIndex);
      const e = Math.min(230, s + 60); // gives fewer than asked
      return result(many(s, e), Math.max(0, e - s), total);
    });
    const b = await servers.open(KODI, live());
    const all = await b.listAll({ id: 'f' }, 5000);
    expect([all.length, all[229].name]).toEqual([230, 'T229']);
    expect(await b.listAll({ id: 'f' }, 100)).toHaveLength(100);
    expect(asked.filter(([a]) => a === 'Browse').length).toBeLessThan(9);
  });
  it('is not fooled by a server that always sends page one', async () => {
    const { servers } = setup((a) => (a === 'Browse' ? result(many(0, 100), 100, 0) : 500));
    expect(await (await servers.open(KODI, live())).listAll({ id: 'f' }, 5000)).toHaveLength(100);
  });
});

it('searches when the server can', async () => {
  const { servers, asked } = setup((a) =>
    a === 'GetSearchCapabilities'
      ? '<Envelope><Body><R><SearchCaps>dc:title, upnp:class</SearchCaps></R></Body></Envelope>'
      : result('<item id="1"><dc:title>x</dc:title><upnp:class>object.item.videoItem.movie</upnp:class><res protocolInfo="http-get:*:video/mp4:*">http://192.168.1.50/1</res></item>', 1, 1),
  );
  const b = await servers.open(KODI, live());
  expect(b.canSearch).toBe(true);
  expect((await b.search('say "hi" \\', 'video')).items).toHaveLength(1);
  expect(asked[asked.length - 1]).toEqual(['Search', expect.objectContaining({ SearchCriteria: 'upnp:class derivedfrom "object.item.videoItem" and dc:title contains "say \\"hi\\" \\\\"' })]);
});

it.each([[701, 'notFound'], [801, 'noAccess'], [720, 'unknown']])('UPnP %i -> %s', async (code, want) => {
  const { servers } = setup((a) => (a === 'Browse' ? kodi('browse-missing').replace('701', String(code)) : 500));
  await expect((await servers.open(KODI, live())).list({ id: 'x' })).rejects.toMatchObject({ code: want });
});

describe('choosing a link', () => {
  const place: Place = { serverId: 's', serverHost: '10.0.0.5', phoneIp: '10.0.0.20', prefix: 24 };
  const res = (url: string, extra = '*', more = {}) => ({ url, info: { protocol: 'http-get', mime: 'image/jpeg', extra }, ...more });
  it('original over converted, thumbnail and other networks', () => {
    const want = res('http://10.0.0.5/full', 'DLNA.ORG_CI=0', { width: 4000, height: 3000 });
    const all = [
      res('http://100.64.0.1/full', '*', { width: 8000, height: 6000 }),
      res('http://10.0.0.5/tn', 'DLNA.ORG_PN=JPEG_TN'),
      res('http://10.0.0.5/conv', 'DLNA.ORG_PN=JPEG_LRG;DLNA.ORG_CI=1', { width: 4096, height: 4096 }),
      res('http://10.0.0.5/med', 'DLNA.ORG_PN=JPEG_MED', { width: 1024, height: 768 }),
      want,
    ];
    expect(chooseRes(all, place)).toBe(want);
    expect(chooseRes([...all].reverse(), place)).toBe(want);
    expect(chooseRes([all[0]], place)).toBe(all[0]);
    expect(chooseRes([], place)).toBeUndefined();
  });
  it('makes an item only of media', () => {
    const o = { container: false, id: '1', parentId: '0', title: '', upnpClass: 'object.item.textItem', captions: [], res: [] };
    expect(toMediaItem(o, place)).toBeNull();
    expect(toMediaItem({ ...o, upnpClass: 'object.item' , res: [res('http://10.0.0.5/a%20b.jpg?x=1'), res('http://10.0.0.5/t', 'DLNA.ORG_PN=JPEG_TN')] }, place)).toMatchObject({
      kind: 'photo', name: 'a b.jpg', thumbUri: 'http://10.0.0.5/t',
    });
  });
});
