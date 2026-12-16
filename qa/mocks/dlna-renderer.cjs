/**
 * A DLNA TV that misbehaves on request. Used two ways:
 * - Jest (src/targets/dlna): `createRenderer({...}).handle(request)`, with the test's clock.
 * - On the PC: `node qa/mocks/dlna-renderer.cjs <PC LAN IP> [port] [quirk=value …]` answers SSDP and HTTP and prints
 *   every command. It plays nothing: position is a clock. It does read the first bytes of the media URL, like a TV.
 * Quirks: see DEFAULTS.
 */
const DEFAULTS = {
  name: 'Mock TV',
  udn: 'uuid:00000000-aaaa-bbbb-cccc-000000000001',
  /** TRANSITIONING for this long after Play. */
  loadMs: 300,
  durationMs: 120000,
  seekModes: ['REL_TIME', 'ABS_TIME'],
  /** false = 501 while paused, as Kodi. */
  seekPaused: false,
  /** false = no Seek action at all. */
  seek: true,
  /** Says PLAYING at once, knows no duration and forgets seeks for this long, as Kodi. */
  openMs: 0,
  /** 1 = gives the duration during `openMs` all the same. */
  earlyDuration: 0,
  /** Volume scale; 0 = no SetVolume. */
  volumeMax: 100,
  /** SetVolume says OK and nothing changes (sound goes to a soundbar). */
  volumeFixed: false,
  /** This many Play / Pause commands after the first Play are answered OK and lost, as a busy Kodi. */
  loses: 0,
  /** SetMute says OK and nothing changes, as Kodi. */
  muteIgnored: false,
  /** 705 on SetAVTransportURI unless stopped first. */
  stopFirst: false,
  /** 402 when the metadata has subtitle elements. */
  strictMetadata: false,
  /** Says PLAYING, position never moves (E-09). */
  black: false,
  /** Accepts the file, then goes back to STOPPED without playing it. */
  cannotPlay: false,
  /** ERROR_OCCURRED in the transport status instead. */
  reportsError: false,
  /** SetAVTransportURI fault, e.g. 714. */
  refuse: 0,
  /** Photos show PLAYING for a moment and then STOPPED, still on screen. */
  photoStops: false,
  /** Photos are drawn outside the player: the state stays STOPPED, as Kodi. */
  photoOutside: false,
  /** GetPositionInfo keeps the previous URI for photos, as Kodi. */
  staleUri: false,
  sink: 'http-get:*:video/mp4:*,http-get:*:video/x-mkv:*,http-get:*:image/jpeg:*,http-get:*:audio/mpeg:*',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const hms = (ms) => [3600, 60, 1].map((n, i) => String(Math.floor(ms / 1000 / n) % (i ? 60 : 1e6)).padStart(2, '0')).join(':');
const unhms = (s) => s.split(':').reduce((a, b) => a * 60 + Number(b), 0) * 1000;

function createRenderer(options = {}, now = Date.now) {
  const q = { ...DEFAULTS, ...options };
  const s = { state: 'NO_MEDIA_PRESENT', uri: '', meta: '', base: 0, at: 0, readyAt: 0, shownUri: '', volume: Math.round(q.volumeMax * 0.3), mute: 0, error: false };
  const log = [];
  const photo = () => /imageItem/.test(s.meta);
  const duration = () => (photo() ? 0 : q.durationMs);
  const position = () => Math.min(duration(), s.base + (s.state === 'PLAYING' && !q.black && !photo() ? Math.max(0, now() - s.at) : 0));

  /** Everything that happens by itself as time passes. */
  function tick() {
    if (s.state === 'TRANSITIONING' && now() >= s.readyAt) {
      if (q.reportsError) { s.state = 'STOPPED'; s.error = true; }
      else if (q.cannotPlay) s.state = 'STOPPED';
      else { s.state = 'PLAYING'; s.at = s.readyAt + q.openMs; }
    }
    if (s.state === 'PLAYING' && photo() && q.photoStops && now() - s.at > 1500) s.state = 'STOPPED';
    if (s.state === 'PLAYING' && !photo() && position() >= duration()) { s.state = 'STOPPED'; s.base = 0; }
  }
  const fault = (code, text = 'Action Failed') => ({ status: 500, body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>${code}</errorCode><errorDescription>${text}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>` });

  /** Hanging on a file whose sender is gone, as Kodi: says OK to everything, does nothing, and stops when it gives up. */
  let hung = null;
  function act(action, a) {
    if (hung && now() >= hung.until) { hung = null; Object.assign(s, { state: 'STOPPED', base: 0 }); }
    if (hung && ['SetAVTransportURI', 'Play', 'Pause', 'Stop', 'Seek'].includes(action)) return {};
    if (hung && action === 'GetTransportInfo') return { CurrentTransportState: 'PLAYING', CurrentTransportStatus: 'OK', CurrentSpeed: 1 };
    if (hung && action === 'GetPositionInfo') return { Track: 1, TrackDuration: hms(duration()), TrackMetaData: s.meta, TrackURI: s.shownUri, RelTime: hms(hung.at), AbsTime: 'NOT_IMPLEMENTED', RelCount: 2147483647, AbsCount: 2147483647 };
    switch (action) {
      case 'GetProtocolInfo': return { Source: '', Sink: q.sink, };
      case 'SetAVTransportURI':
        if (q.refuse) return q.refuse;
        if (q.stopFirst && ['PLAYING', 'PAUSED_PLAYBACK', 'TRANSITIONING'].includes(s.state)) return 705;
        if (q.strictMetadata && /sec:|text\/srt/.test(a.CurrentURIMetaData)) return 402;
        Object.assign(s, { state: 'STOPPED', uri: a.CurrentURI, meta: a.CurrentURIMetaData, base: 0, error: false });
        if (!(q.staleUri && photo())) s.shownUri = a.CurrentURI;
        if (api.onMedia) api.onMedia(a.CurrentURI);
        return {};
      case 'Play':
        if (!s.uri) return 701;
        if (s.state === 'PAUSED_PLAYBACK' && q.loses > 0) { q.loses--; return {}; }
        if (s.state === 'PAUSED_PLAYBACK') Object.assign(s, { state: 'PLAYING', at: now() });
        else if (photo() && q.photoOutside) s.state = 'STOPPED';
        else if (s.state !== 'PLAYING') Object.assign(s, { state: 'TRANSITIONING', readyAt: now() + q.loadMs, base: 0 });
        return {};
      case 'Pause':
        if (s.state !== 'PLAYING' || photo()) return 701;
        if (q.loses > 0) { q.loses--; return {}; }
        s.base = position(); s.state = 'PAUSED_PLAYBACK';
        return {};
      case 'Stop': Object.assign(s, { state: s.uri ? 'STOPPED' : s.state, base: 0 }); return {};
      case 'Seek':
        if (!q.seek) return 401;
        if (!q.seekModes.includes(a.Unit)) return 710;
        if (s.state !== 'PLAYING' && !(q.seekPaused && s.state === 'PAUSED_PLAYBACK')) return 501;
        if (now() >= s.at) Object.assign(s, { base: unhms(a.Target), at: now() });
        return {};
      case 'GetTransportInfo': return { CurrentTransportState: s.state, CurrentTransportStatus: s.error ? 'ERROR_OCCURRED' : 'OK', CurrentSpeed: 1 };
      case 'GetPositionInfo': {
        const on = s.state === 'PLAYING' || s.state === 'PAUSED_PLAYBACK';
        return { Track: on ? 1 : 0, TrackDuration: hms(on && now() >= s.at - q.openMs * q.earlyDuration ? duration() : 0), TrackMetaData: s.meta, TrackURI: s.shownUri, RelTime: hms(on ? position() : 0), AbsTime: 'NOT_IMPLEMENTED', RelCount: 2147483647, AbsCount: 2147483647 };
      }
      case 'GetVolume': return q.volumeMax ? { CurrentVolume: s.volume } : 401;
      case 'SetVolume':
        if (!q.volumeMax) return 401;
        if (Number(a.DesiredVolume) > q.volumeMax) return 402;
        if (!q.volumeFixed) s.volume = Number(a.DesiredVolume);
        return {};
      case 'GetMute': return { CurrentMute: s.mute };
      case 'SetMute': if (!q.muteIgnored) s.mute = Number(a.DesiredMute); return {};
      default: return 401;
    }
  }

  const services = { AVTransport: ['SetAVTransportURI', 'GetTransportInfo', 'GetPositionInfo', 'Play', 'Pause', 'Stop', ...(q.seek ? ['Seek'] : [])], RenderingControl: ['GetMute', 'SetMute', ...(q.volumeMax ? ['GetVolume', 'SetVolume'] : [])], ConnectionManager: ['GetProtocolInfo'] };
  const scpd = (name) => `<?xml version="1.0"?><scpd xmlns="urn:schemas-upnp-org:service-1-0"><actionList>${services[name].map((a) => `<action><name>${a}</name></action>`).join('')}</actionList><serviceStateTable>${name === 'AVTransport' ? `<stateVariable><name>A_ARG_TYPE_SeekMode</name><allowedValueList>${q.seekModes.map((m) => `<allowedValue>${m}</allowedValue>`).join('')}</allowedValueList></stateVariable>` : ''}${name === 'RenderingControl' && q.volumeMax ? `<stateVariable><name>Volume</name><allowedValueRange><minimum>0</minimum><maximum>${q.volumeMax}</maximum></allowedValueRange></stateVariable>` : ''}</serviceStateTable></scpd>`;
  const description = () => `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>${esc(q.name)}</friendlyName><manufacturer>Mock</manufacturer><modelName>M1</modelName><UDN>${q.udn}</UDN><serviceList>${Object.keys(services).map((n) => `<service><serviceType>urn:schemas-upnp-org:service:${n}:1</serviceType><serviceId>urn:upnp-org:serviceId:${n}</serviceId><SCPDURL>/${n}.xml</SCPDURL><controlURL>/ctl/${n}</controlURL></service>`).join('')}</serviceList></device></root>`;

  const api = {
    quirks: q, log, state: s, position,
    /** Set by the PC server: called with the URL the "TV" should read. */
    onMedia: null,
    hang(at, ms) { Object.assign(s, { state: 'PLAYING', uri: s.uri || 'http://192.168.1.20:8735/old/gone.mp4', base: at }); s.shownUri = s.shownUri || s.uri; hung = { at, until: now() + ms }; },
    /** What the TV's own remote, or another app, does. */
    remoteStop() { tick(); s.state = 'STOPPED'; s.base = 0; },
    otherApp(uri = 'http://192.168.1.77:9000/other.mp4') { Object.assign(s, { state: 'PLAYING', uri, shownUri: uri, meta: '', base: 0, at: now() }); },
    /** `{ method, url, body }` → `{ status, body }`. */
    handle({ method, url, body = '' }) {
      tick();
      const path = url.replace(/^https?:\/\/[^/]+/, '') || '/';
      if (method === 'GET') {
        if (path === '/' || path === '/dmr.xml') return { status: 200, body: description() };
        const name = path.slice(1).replace('.xml', '');
        return services[name] ? { status: 200, body: scpd(name) } : { status: 404, body: '' };
      }
      const m = /<u:(\w+)[\s>]([\s\S]*)<\/u:\1>/.exec(body);
      if (!m) return fault(401, 'Invalid Action');
      const args = Object.fromEntries([...m[2].slice(m[2].indexOf('>') + 1).matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)].map((x) => [x[1], unesc(x[2])]));
      if (!m[1].startsWith('Get')) log.push([m[1], ...['Unit', 'Target', 'DesiredVolume', 'DesiredMute', 'CurrentURI'].filter((k) => k in args).map((k) => args[k])].join(' '));
      const r = act(m[1], args);
      if (typeof r === 'number') return fault(r);
      tick();
      return { status: 200, body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${m[1]}Response xmlns:u="urn:x">${Object.entries(r).map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('')}</u:${m[1]}Response></s:Body></s:Envelope>` };
    },
  };
  return api;
}

module.exports = { createRenderer };

if (require.main === module) {
  const http = require('node:http');
  const dgram = require('node:dgram');
  const [ip, port = '18300', ...pairs] = process.argv.slice(2);
  if (!ip) throw new Error('usage: node dlna-renderer.cjs <PC LAN IP> [port] [quirk=value …]');
  const quirks = Object.fromEntries(pairs.map((p) => { const [k, v] = p.split('='); return [k, k === 'seekModes' ? v.split(',') : /^(true|false|\d+)$/.test(v) ? JSON.parse(v) : v]; }));
  const tv = createRenderer(quirks);
  tv.onMedia = (u) => http.get(u, { headers: { Range: 'bytes=0-' } }, (r) => { let n = 0; r.on('data', (d) => { n += d.length; if (n > 65536) r.destroy(); }).on('close', () => console.log('  media', r.statusCode, r.headers['content-type'], n, 'bytes')); }).on('error', (e) => console.log('  media ERR', e.code));
  http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      const n = tv.log.length;
      const r = tv.handle({ method: req.method, url: req.url, body });
      for (const l of tv.log.slice(n)) console.log(new Date().toISOString().slice(11, 23), l, '->', r.status);
      res.writeHead(r.status, { 'Content-Type': 'text/xml; charset="utf-8"' }).end(r.body);
    });
  }).listen(Number(port), ip, () => console.log(`http://${ip}:${port}/`));
  const u = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  u.on('message', (m, from) => {
    const st = /\r\nST:\s*(\S+)/i.exec(m.toString())?.[1];
    if (!/^M-SEARCH/.test(m.toString()) || !/MediaRenderer|ssdp:all|rootdevice/.test(st ?? '')) return;
    u.send(`HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nEXT:\r\nLOCATION: http://${ip}:${port}/\r\nST: ${st}\r\nUSN: ${tv.quirks.udn}::${st}\r\n\r\n`, from.port, from.address);
  });
  u.bind(1900, () => u.addMembership('239.255.255.250', ip));
}
