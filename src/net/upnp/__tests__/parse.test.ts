import { isKind, parseDeviceDescription, serviceOf } from '../device';
import { parseDidl } from '../didlParse';
import { parseProtocolList } from '../protocolInfo';
import { parseScpd } from '../scpd';
import { parseSoap, soapEnvelope, UpnpError } from '../soap';
import { parseSsdp, usnToUdn } from '../ssdp';
import { kodi, utf8 } from '../testing';
import { formatResDuration, formatUpnpTime, parseUpnpTime } from '../time';
import { resolveUrl, sameSubnet, urlParts } from '../url';
import { childText, decodeEntities, decodeXmlBytes, escapeXml, parseXml, child } from '../xml';

const LOC = 'http://192.168.1.50:2047/';

describe('device description', () => {
  it('reads Kodi as a renderer', () => {
    const [d, ...rest] = parseDeviceDescription(kodi('renderer'), LOC);
    expect(rest).toHaveLength(0);
    expect(d).toMatchObject({ udn: 'uuid:11111111-2222-3333-4444-555555555555', name: 'Living Room Kodi', brand: 'XBMC Foundation', model: 'Kodi' });
    expect(isKind(d.type, 'MediaRenderer')).toBe(true);
    expect(serviceOf(d, 'AVTransport')?.controlUrl).toBe(
      'http://192.168.1.50:2047/AVTransport/11111111-2222-3333-4444-555555555555/control.xml',
    );
    expect(serviceOf(d, 'RenderingControl')?.scpdUrl).toMatch(/^http:\/\/192\.168\.1\.50:2047\/RenderingControl\/.*scpd\.xml$/);
  });
  it('tells a media server apart', () => {
    const [d] = parseDeviceDescription(kodi('server'), 'http://192.168.1.50:1457/DeviceDescription.xml');
    expect(isKind(d.type, 'MediaRenderer')).toBe(false);
    expect(isKind(d.type, 'MediaServer')).toBe(true);
  });

  const tv = (inner: string, head = '') =>
    `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0">${head}<device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:2</deviceType><UDN>uuid:a</UDN>${inner}</device></root>`;
  const svc = (control: string) =>
    `<serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:2</serviceType><controlURL>${control}</controlURL></service></serviceList>`;

  it.each([
    ['relative path', 'upnp/control/AVT', '', 'http://10.0.0.5:9197/tv/upnp/control/AVT'],
    ['absolute path', '/ctl', '', 'http://10.0.0.5:9197/ctl'],
    ['parent folder', '../ctl?x=1&amp;y=2', '', 'http://10.0.0.5:9197/ctl?x=1&y=2'],
    ['full URL', 'http://10.0.0.5:1/c', '', 'http://10.0.0.5:1/c'],
    ['URLBase', 'ctl', '<URLBase>http://10.0.0.5:7676/base/</URLBase>', 'http://10.0.0.5:7676/base/ctl'],
    ['URLBase without a slash', '/ctl', '<URLBase>http://10.0.0.5:7676</URLBase>', 'http://10.0.0.5:7676/ctl'],
    ['URLBase of another card', '/ctl', '<URLBase>http://127.0.0.1:7676/</URLBase>', 'http://10.0.0.5:9197/ctl'],
    ['broken URLBase', '/ctl', '<URLBase>:::</URLBase>', 'http://10.0.0.5:9197/ctl'],
  ])('control URL: %s', (_n, control, head, want) => {
    const [d] = parseDeviceDescription(tv(svc(control), head), 'http://10.0.0.5:9197/tv/dmr.xml');
    expect(serviceOf(d, 'AVTransport')?.controlUrl).toBe(want);
  });
  it('finds a renderer embedded in another device', () => {
    const inner = `<friendlyName>Outer</friendlyName><deviceList><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><UDN>uuid:b</UDN><friendlyName>Inner &amp; co</friendlyName></device></deviceList>`;
    const list = parseDeviceDescription(tv(inner).replace('MediaRenderer:2', 'Basic:1'), LOC);
    expect(list.map((d) => [d.udn, d.name])).toEqual([['uuid:a', 'Outer'], ['uuid:b', 'Inner & co']]);
  });
  it('survives missing fields', () => {
    expect(parseDeviceDescription(tv(''), LOC)[0]).toMatchObject({ name: 'TV', services: [], brand: undefined });
    expect(parseDeviceDescription(tv('<modelName>X90</modelName>'), LOC)[0].name).toBe('X90');
    expect(parseDeviceDescription('<root><device><friendlyName>no id</friendlyName></device></root>', LOC)).toEqual([]);
    expect(parseDeviceDescription('<html><body>404</body></html>', LOC)).toEqual([]);
    expect(parseDeviceDescription('', LOC)).toEqual([]);
    expect(parseDeviceDescription('not xml', LOC)).toEqual([]);
  });
});

describe('encodings', () => {
  const title = (bytes: Uint8Array) => childText(parseXml(decodeXmlBytes(bytes)) ?? undefined, 'a');
  it('reads UTF-8 even when it is declared as Latin-1', () => {
    expect(title(utf8('<?xml version="1.0" encoding="ISO-8859-1"?><a>Phòng khách</a>'))).toBe('Phòng khách');
  });
  it('reads Latin-1 that claims to be UTF-8', () => {
    expect(title(new Uint8Array(Buffer.from('<?xml version="1.0" encoding="utf-8"?><a>Küche</a>', 'latin1')))).toBe('Küche');
  });
  it('reads Windows-1252 punctuation', () => {
    expect(title(new Uint8Array([...utf8('<a>Bob'), 0x92, ...utf8('s TV</a>')]))).toBe('Bob’s TV');
  });
  it('reads UTF-16 and a UTF-8 BOM', () => {
    expect(title(new Uint8Array([0xff, 0xfe, ...Buffer.from('<a>TV é</a>', 'utf16le')]))).toBe('TV é');
    expect(title(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('<a>TV</a>')]))).toBe('TV');
  });
  it('skips rubbish around the document and keeps a bare &', () => {
    expect(title(utf8('\r\n  <a>Tom & Jerry</a>\u0000\u0000'))).toBe('Tom & Jerry');
  });
  it('reads CDATA as is', () => {
    expect(childText(parseXml('<a><b><![CDATA[x &amp; <y>]]></b></a>')?.a as never, 'b')).toBe('x &amp; <y>');
  });
});

describe('entities', () => {
  it('decodes exactly one level', () => {
    expect(decodeEntities('K&#7923; ngh&#x1EC9; &amp;amp; &bogus; &')).toBe('Kỳ nghỉ &amp; &bogus; &');
  });
  it('round-trips through escapeXml', () => {
    const s = `Tom & "Jerry" <b>'s</b> ngày 1/1 &amp; %25`;
    expect(decodeEntities(escapeXml(s))).toBe(s);
    expect(escapeXml('a\u0001b\n')).toBe('ab\n');
  });
});

describe('SOAP', () => {
  it('builds the envelope with escaped arguments in order', () => {
    const x = soapEnvelope('urn:schemas-upnp-org:service:AVTransport:1', 'Seek', [['InstanceID', 0], ['Unit', 'REL_TIME'], ['Target', '<&>']]);
    expect(x).toContain('<u:Seek xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>&lt;&amp;&gt;</Target></u:Seek>');
  });
  it('reads Kodi answers', () => {
    expect(parseSoap(200, kodi('transport-playing'))).toEqual({ CurrentTransportState: 'PLAYING', CurrentTransportStatus: 'OK', CurrentSpeed: '1' });
    expect(parseSoap(200, kodi('position-playing'))).toMatchObject({ TrackDuration: '00:02:00', TrackURI: 'http://192.168.1.50:8735/token/clip.mp4' });
    expect(parseSoap(200, kodi('play'))).toEqual({});
    expect(parseSoap(200, kodi('volume'))).toEqual({ CurrentVolume: '100' });
  });
  const code = (status: number, xml: string) => {
    try {
      parseSoap(status, xml);
    } catch (e) {
      return e instanceof UpnpError ? [e.code, e.httpStatus] : e;
    }
    return 'no error';
  };
  it('reads faults', () => {
    expect(code(500, kodi('seek-stopped'))).toEqual([501, 500]);
    expect(code(500, kodi('seek-abs'))).toEqual([701, 500]);
    expect(code(200, kodi('browse-missing'))).toEqual([701, 200]);
  });
  it('reads broken answers', () => {
    expect(code(500, '')).toEqual([0, 500]);
    expect(code(403, '<html>Forbidden</html>')).toEqual([0, 403]);
    expect(code(500, '<s:Envelope><s:Body><s:Fault><faultstring>boom</faultstring></s:Fault></s:Body></s:Envelope>')).toEqual([0, 500]);
    expect(parseSoap(200, '')).toEqual({});
    expect(parseSoap(200, '<Envelope><Body><X><A>1</A><B/></X></Body></Envelope>')).toEqual({ A: '1', B: '' });
  });
});

describe('SCPD', () => {
  it('reads actions, seek modes and the volume range of Kodi', () => {
    expect(parseScpd(kodi('scpd-av')).actions.has('Seek')).toBe(true);
    expect(parseScpd(kodi('scpd-av')).allowed('A_ARG_TYPE_SeekMode')).toContain('REL_TIME');
    expect(parseScpd(kodi('scpd-rc')).range('Volume')).toEqual({ min: 0, max: 100 });
  });
  it('is empty, not wrong, for garbage', () => {
    const s = parseScpd('nope');
    expect([s.actions.size, s.allowed('x'), s.range('Volume')]).toEqual([0, [], undefined]);
  });
});

describe('DIDL', () => {
  const didl = (name: string) => parseDidl(parseSoap(200, kodi(name)).Result);
  it('reads folders', () => {
    expect(didl('browse-root').map((o) => [o.container, o.title])).toEqual([[true, 'Music Library'], [true, 'Video Library']]);
  });
  it('keeps URLs byte for byte and drops "Unknown"', () => {
    const v = didl('browse-videos');
    expect(v).toHaveLength(3);
    const big = v.find((o) => o.title === 'big2g');
    expect(big?.res.map((r) => r.url)).toEqual([
      'http://192.168.1.50:1457/%25/7c658d56caf6341f8f1f43233559e005/big2g.mp4',
      'http://100.64.0.10:1457/%25/7c658d56caf6341f8f1f43233559e005/big2g.mp4',
      'http://172.20.0.1:1457/%25/7c658d56caf6341f8f1f43233559e005/big2g.mp4',
    ]);
    expect(big?.res[0].sizeBytes).toBe(2405808737);
    expect(big?.artist).toBeUndefined();
    expect(v.some((o) => o.title === 'Kỳ nghỉ & biển' && o.res[0].url.includes('%25e1%25bb'))).toBe(true);
  });
  it('survives odd items', () => {
    const list = parseDidl(
      '<DIDL-Lite><item><dc:title>no id</dc:title></item>' +
        '<item id="1"><dc:title/><res>http://h/1</res><res protocolInfo="http-get:*:image/jpeg:*" resolution="1920X1080" size="x" duration="?">http://h/a b.jpg</res>' +
        '<res protocolInfo="internal:*:image/jpeg:*">file:///x</res></item>' +
        '<item id="2"><res protocolInfo="http-get:*:video/mp4:*" duration="1:02:03.500" pv:subtitleFileUri="http://h/2.srt">http://h/2</res><sec:CaptionInfoEx sec:type="srt">http://h/2.srt</sec:CaptionInfoEx></item></DIDL-Lite>',
    );
    expect(list.map((o) => o.id)).toEqual(['1', '2']);
    expect(list[0].res).toEqual([{ url: 'http://h/a b.jpg', info: { protocol: 'http-get', mime: 'image/jpeg', extra: '*' }, width: 1920, height: 1080 }]);
    expect(list[1].res[0].durationMs).toBe(3723500);
    expect(list[1].captions).toEqual(['http://h/2.srt']);
    expect(parseDidl('')).toEqual([]);
  });
});

it('SSDP answers', () => {
  const a = parseSsdp('HTTP/1.1 200 OK\r\nLocation: http://192.168.1.50:2047/\r\nST:urn:x\r\nUSN: uuid:a-b::urn:x\r\nEXT:\r\n\r\n', '192.168.1.50');
  expect(a).toEqual({ ip: '192.168.1.50', headers: { location: 'http://192.168.1.50:2047/', st: 'urn:x', usn: 'uuid:a-b::urn:x', ext: '' } });
  expect(parseSsdp('HTTP/1.0 200 OK\nLOCATION:http://h/d.xml', 'h')?.headers.location).toBe('http://h/d.xml');
  expect(parseSsdp('M-SEARCH * HTTP/1.1\r\nMAN: "ssdp:discover"\r\n\r\n', 'h')).toBeNull();
  expect(parseSsdp('HTTP/1.1 404 Not Found\r\n\r\n', 'h')).toBeNull();
  expect(parseSsdp('', 'h')).toBeNull();
  expect([usnToUdn('uuid:a-b::urn:x'), usnToUdn('uuid:a-b'), usnToUdn('urn:x'), usnToUdn(undefined)]).toEqual(['uuid:a-b', 'uuid:a-b', undefined, undefined]);
});

it('UPnP times', () => {
  expect(['00:02:00', '1:02:03.5', '0:00:01.1/4', '02:05', '', 'NOT_IMPLEMENTED', undefined, '123:00:00'].map(parseUpnpTime)).toEqual([
    120000, 3723500, 1250, 125000, undefined, undefined, undefined, 442800000,
  ]);
  expect([formatUpnpTime(3723999), formatUpnpTime(-5), formatResDuration(3723999)]).toEqual(['01:02:03', '00:00:00', '01:02:03.999']);
});

it('protocol info', () => {
  const sink = parseProtocolList(parseSoap(200, kodi('protocolInfo')).Sink);
  expect(sink[0]).toEqual({ protocol: 'http-get', mime: '*', extra: '*' });
  expect(sink.some((p) => p.mime === 'audio/mpeg')).toBe(true);
  expect(parseProtocolList('http-get:*:video/mp4:A=1\\,2;B=3,,junk,rtsp:*:audio/x:*')).toEqual([
    { protocol: 'http-get', mime: 'video/mp4', extra: 'A=1\\,2;B=3' },
    { protocol: 'rtsp', mime: 'audio/x', extra: '*' },
  ]);
});

it('URLs and subnets', () => {
  expect(urlParts('http://[fe80::1]:80/x')).toMatchObject({ host: '[fe80::1]', port: 80 });
  expect(urlParts('ftp://x')).toBeNull();
  expect(resolveUrl('http://h:1', 'a')).toBe('http://h:1/a');
  expect(resolveUrl('http://h:1/a/b?c=/d/', 'e')).toBe('http://h:1/a/e');
  expect([sameSubnet('192.168.1.2', '192.168.1.200'), sameSubnet('192.168.1.2', '192.168.2.2'), sameSubnet('10.0.1.2', '10.0.9.2', 16), sameSubnet('x', '10.0.0.1')]).toEqual([true, false, true, false]);
  expect(child(undefined, 'a')).toBeUndefined();
});
