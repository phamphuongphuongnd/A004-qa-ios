// Mock Samsung TV (Tizen): http + ws on the API port, wss on the TLS port.
// It proves only that TVBeam sends what docs/lanes/L5.md says a Samsung TV expects. It says nothing about a real TV.
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { WebSocketServer } = require('ws');
const { certOf, makeCert } = require('./cert');
const { slowQueue, power, heard } = require('./common');

const APPS = [
  { appId: '111299001912', name: 'YouTube', app_type: 2, is_lock: 0, icon: '' },
  { appId: '3201907018807', name: 'Netflix', app_type: 2, is_lock: 0, icon: '' },
  { appId: 'org.tizen.browser', name: 'Internet', app_type: 4, is_lock: 0, icon: '' },
];

/**
 * quirks: answer 'allow' | 'deny' | 'silent' (nobody picks up the TV's remote) | 'timeout' (the TV gives up)
 *         tokens false = 2016 model: no token, plain ws · apps false = newer model: never tells its apps
 *         rest false = no /applications · slowMs = time per message · noPong = never answers pings · remote false = switched off
 */
async function startSamsung({ host = '127.0.0.1', ports = {}, name = 'Samsung Q60', ...quirks } = {}) {
  const q = { answer: 'allow', tokens: true, apps: true, rest: true, slowMs: 0, noPong: false, remote: true, ...quirks };
  let identity = certOf('SmartViewSDK');
  const tokens = new Set();
  const tv = { keys: [], box: null, texts: [], opened: [], prompts: 0, received: 0, clientName: null };
  const channels = new Set();

  const info = () => ({
    id: 'uuid:0000-mock-samsung', name: `[TV] ${name}`, type: 'Samsung SmartTV', version: '2.0.25',
    device: {
      id: 'uuid:0000-mock-samsung', duid: 'uuid:0000-mock-samsung', name: `[TV] ${name}`, modelName: 'QE55Q60', type: 'Samsung SmartTV', OS: 'Tizen',
      wifiMac: 'aa:bb:cc:00:11:22', PowerState: 'on', ...(q.tokens ? { TokenAuthSupport: 'true' } : {}),
    },
    isSupport: JSON.stringify({ remote_available: String(q.remote) }),
  });
  const onRequest = (req, res) => {
    const end = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (req.url === '/api/v2/') return end(200, info());
    const app = /^\/api\/v2\/applications\/(.+)$/.exec(decodeURIComponent(req.url))?.[1];
    if (!app) return end(404, {});
    if (!q.rest) return end(500, {});
    if (!APPS.some((a) => a.appId === app)) return end(404, { code: 404, message: 'Not found', status: 404 });
    if (req.method === 'POST') tv.opened.push(app);
    return end(200, { ok: true });
  };

  const onSocket = (secure) => (ws, req) => {
    const url = new URL(req.url, 'http://tv');
    ws.on('error', () => {});
    if (!url.pathname.endsWith('/samsung.remote.control')) return ws.close();
    channels.add(ws);
    ws.on('close', () => channels.delete(ws));
    const say = (event, data) => ws.readyState === 1 && ws.send(JSON.stringify({ event, data }));
    ws.say = say;
    tv.clientName = Buffer.from(url.searchParams.get('name') ?? '', 'base64').toString();
    const token = url.searchParams.get('token');
    let inside = false;
    const letIn = () => {
      inside = true;
      const fresh = secure && !tokens.has(token) ? String(crypto.randomInt(1e7, 1e8)) : undefined;
      if (fresh) tokens.add(fresh);
      say('ms.channel.connect', { clients: [], id: crypto.randomUUID(), ...(fresh ? { token: fresh } : {}) });
    };
    const refuse = (event) => () => {
      say(event, {});
      ws.close();
    };
    if (secure && token && tokens.has(token)) letIn();
    else if (!secure && q.tokens) refuse('ms.channel.unauthorized')();
    else {
      tv.prompts++;
      if (q.answer === 'allow') setTimeout(letIn, 20);
      else if (q.answer === 'deny') setTimeout(refuse('ms.channel.unauthorized'), 20);
      else if (q.answer === 'timeout') setTimeout(refuse('ms.channel.timeOut'), 20);
    }
    const take = slowQueue(() => q.slowMs);
    ws.on('ping', (d) => take(() => !q.noPong && ws.readyState === 1 && ws.pong(d)));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      const p = m.params ?? {};
      tv.received++;
      take(() => {
        if (!inside) return;
        if (m.method === 'ms.remote.control') {
          if (p.TypeOfRemote === 'SendRemoteKey' && p.Cmd === 'Click') tv.keys.push(p.DataOfCmd);
          else if (p.TypeOfRemote === 'SendInputString') {
            const text = Buffer.from(p.Cmd, p.DataOfCmd).toString('utf8');
            tv.texts.push(text);
            if (tv.box !== null) tv.box = text;
          } else if (p.TypeOfRemote === 'SendInputEnd') tv.keys.push('(done)');
        } else if (p.event === 'ed.installedApp.get') {
          if (q.apps) say(p.event, { data: APPS });
        } else if (p.event === 'ed.apps.launch') {
          const known = APPS.some((a) => a.appId === p.data.appId);
          if (known) tv.opened.push(p.data.appId);
          say(p.event, known ? 200 : 404);
        }
      });
    });
  };

  const plug = power(() => {
    const api = http.createServer(onRequest);
    const secure = https.createServer({ key: identity.key, cert: identity.cert });
    new WebSocketServer({ server: api, autoPong: false }).on('connection', onSocket(false));
    new WebSocketServer({ server: secure, autoPong: false }).on('connection', onSocket(true));
    return { api, tls: secure };
  }, host);
  let used = await plug.on(ports);

  return {
    tv, q,
    portMap: () => ({ 8001: used.api, ...(q.tokens ? { 8002: used.tls } : {}) }),
    /** Opens / closes the TV's own keyboard, with what is already in the box. Resolves when the phones know. */
    openBox(text = '') {
      tv.box = text;
      for (const c of channels) {
        c.say('ms.remote.imeStart', 'text');
        if (text) c.say('ms.remote.imeUpdate', Buffer.from(text).toString('base64'));
      }
      return heard(channels);
    },
    closeBox() {
      tv.box = null;
      for (const c of channels) c.say('ms.remote.imeEnd', undefined);
      return heard(channels);
    },
    forgetPhones: () => tokens.clear(),
    open: () => plug.open(),
    cut: () => plug.cut(),
    off: () => plug.off(),
    on: async () => void (used = await plug.on(used)),
    async newCertificate() {
      await plug.off();
      identity = makeCert('SmartViewSDK');
      used = await plug.on(used);
    },
  };
}

module.exports = { startSamsung };
