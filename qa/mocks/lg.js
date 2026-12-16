// Mock LG webOS TV: SSAP over wss (and ws), with the D-pad socket on the same port.
// It proves only that TVBeam sends what docs/lanes/L5.md says an LG TV expects. It says nothing about a real TV.
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { WebSocketServer } = require('ws');
const { certOf, makeCert } = require('./cert');
const { slowQueue, power, heard } = require('./common');

const APPS = [
  { id: 'netflix', title: 'Netflix' }, { id: 'youtube.leanback.v4', title: 'YouTube' }, { id: 'com.webos.app.browser', title: 'Web Browser' },
];
const UUID = '11111111-2222-3333-4444-mocklg000000';

/**
 * quirks: answer 'allow' | 'deny' | 'silent' · plainOnly = before 2018: no TLS · closedPlain = after the update: only TLS
 *         apps false = refuses the list · keyboard false = does not tell about text boxes · tuner false · slowMs
 */
async function startLg({ host = '127.0.0.1', ports = {}, ...quirks } = {}) {
  const q = { answer: 'allow', plainOnly: false, closedPlain: false, apps: true, keyboard: true, tuner: true, slowMs: 0, ...quirks };
  let identity = certOf('LGE TV SSG');
  const keys = new Set();
  const tv = { buttons: [], requests: [], box: null, opened: [], prompts: 0, muted: false, volume: 10, manifest: null, on: true, received: 0 };
  const subscribers = new Set();

  const widget = () => ({ currentWidget: { focus: tv.box !== null, contentType: 'text', hiddenText: false }, focusChanged: true });
  const services = () => ['api', 'audio', 'media.controls', 'system', 'system.launcher', ...(q.tuner ? ['tv'] : [])].map((name) => ({ name, version: 1 }));
  /** An object = the answer; a text = an error. */
  const answer = (uri, p, secure) => {
    switch (uri) {
      case 'api/getServiceList': return { services: services() };
      case 'com.webos.service.connectionmanager/getinfo':
        return { wiredInfo: { macAddress: 'aa:aa:aa:00:00:01' }, wifiInfo: { macAddress: 'aa:aa:aa:00:00:02' } };
      case 'com.webos.service.networkinput/getPointerInputSocket':
        // Names an address of its own, as some TVs with two network cards do.
        return { socketPath: `${secure ? 'wss' : 'ws'}://10.9.9.9:${secure ? 3001 : 3000}/resources/${crypto.randomUUID()}/netinput.pointer.sock` };
      case 'com.webos.applicationManager/listLaunchPoints': return q.apps ? { launchPoints: APPS } : '401 insufficient permissions';
      case 'com.webos.applicationManager/listApps': return q.apps ? { apps: APPS } : '401 insufficient permissions';
      case 'com.webos.service.ime/registerRemoteKeyboard': return q.keyboard ? widget() : '404 no such service or method';
      case 'com.webos.service.ime/insertText':
        if (tv.box !== null) tv.box = p.replace ? p.text : tv.box + p.text;
        return {};
      case 'com.webos.service.ime/deleteCharacters':
        if (tv.box !== null) tv.box = [...tv.box].slice(0, -p.count).join('');
        return {};
      case 'com.webos.service.ime/sendEnterKey':
        tv.buttons.push('(enter)');
        return {};
      case 'com.webos.service.tvpower/power/getPowerState': return { state: tv.on ? 'Active' : 'Suspend' };
      case 'system.launcher/launch':
        if (!APPS.some((a) => a.id === p.id)) return '500 Application error';
        tv.opened.push(p.id);
        return { sessionId: 'x', id: p.id };
      case 'audio/getVolume': return { volume: tv.volume, muted: tv.muted };
      case 'audio/setMute':
        tv.muted = p.mute;
        return {};
      case 'audio/volumeUp':
        tv.volume = Math.min(100, tv.volume + 1);
        return {};
      case 'audio/volumeDown':
        tv.volume = Math.max(0, tv.volume - 1);
        return {};
      case 'system/turnOff':
        tv.on = false;
        return {};
      case 'tv/channelUp': case 'tv/channelDown': return q.tuner ? {} : '404 no such service or method';
      case 'media.controls/play': case 'media.controls/pause': case 'media.controls/rewind': case 'media.controls/fastForward': return {};
      default: return '404 no such service or method';
    }
  };

  const onPad = (ws, take) => {
    ws.on('message', (raw) => {
      tv.received++;
      const m = Object.fromEntries(String(raw).trim().split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));
      take(() => tv.buttons.push(m.type === 'click' ? 'CLICK' : m.name));
    });
  };

  const onSocket = (secure) => (ws, req) => {
    ws.on('error', () => {});
    const take = slowQueue(() => q.slowMs);
    ws.on('ping', (d) => take(() => ws.readyState === 1 && ws.pong(d)));
    if (req.url.startsWith('/resources/')) return onPad(ws, take);
    let inside = false;
    let watching = null;
    const say = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
    ws.on('close', () => subscribers.delete(watching));

    const onRegister = (m, p) => {
      tv.manifest = p.manifest;
      const enter = () => {
        inside = true;
        const key = keys.has(p['client-key']) ? p['client-key'] : crypto.randomBytes(16).toString('hex');
        keys.add(key);
        say({ type: 'registered', id: m.id, payload: { 'client-key': key } });
      };
      if (keys.has(p['client-key'])) return enter();
      tv.prompts++;
      say({ type: 'response', id: m.id, payload: { pairingType: 'PROMPT', returnValue: true } });
      if (q.answer === 'allow') setTimeout(enter, 20);
      else if (q.answer === 'deny') setTimeout(() => say({ type: 'error', id: m.id, error: '403 User denied access', payload: '' }), 20);
    };
    const onMessage = (m) => {
      const p = m.payload ?? {};
      if (m.type === 'hello') {
        return say({ type: 'hello', id: m.id, payload: { deviceOS: 'webOS', deviceType: 'tv', deviceUUID: UUID, pairingTypes: ['PIN', 'PROMPT'] } });
      }
      if (m.type === 'register') return onRegister(m, p);
      const uri = String(m.uri).replace('ssap://', '');
      tv.requests.push(uri);
      const a = inside ? answer(uri, p, secure) : '401 insufficient permissions';
      if (typeof a === 'string') return say({ type: 'error', id: m.id, error: a, payload: { returnValue: false } });
      if (m.type === 'subscribe' && uri.endsWith('registerRemoteKeyboard')) {
        watching = () => say({ type: 'response', id: m.id, payload: widget() });
        watching.ws = ws;
        subscribers.add(watching);
      }
      return say({ type: 'response', id: m.id, payload: { returnValue: true, ...a } });
    };
    ws.on('message', (raw) => {
      tv.received++;
      take(() => onMessage(JSON.parse(raw)));
    });
  };

  const plug = power(() => {
    const servers = {};
    if (!q.closedPlain) servers.plain = http.createServer();
    if (!q.plainOnly) servers.tls = https.createServer({ key: identity.key, cert: identity.cert });
    for (const [name, server] of Object.entries(servers)) {
      new WebSocketServer({ server, autoPong: false }).on('connection', onSocket(name === 'tls'));
    }
    return servers;
  }, host);
  let used = await plug.on(ports);

  return {
    tv, q, uuid: UUID,
    portMap: () => ({ ...(used.plain ? { 3000: used.plain } : {}), ...(used.tls ? { 3001: used.tls } : {}) }),
    openBox(text = '') {
      tv.box = text;
      for (const tell of subscribers) tell();
      return heard([...subscribers].map((tell) => tell.ws));
    },
    closeBox() {
      tv.box = null;
      for (const tell of subscribers) tell();
      return heard([...subscribers].map((tell) => tell.ws));
    },
    forgetPhones: () => keys.clear(),
    open: () => plug.open(),
    cut: () => plug.cut(),
    off: () => plug.off(),
    on: async () => void (used = await plug.on(used)),
    /** LG's update: the plain port is gone, TLS is there. */
    async update() {
      await plug.off();
      q.plainOnly = false;
      q.closedPlain = true;
      used = await plug.on({});
    },
    async newCertificate() {
      await plug.off();
      identity = makeCert('LGE TV SSG');
      used = await plug.on(used);
    },
  };
}

module.exports = { startLg };
