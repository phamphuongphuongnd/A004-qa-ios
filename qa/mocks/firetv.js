// Mock Fire TV: the control API on 8080 (https, own certificate), the wake address on 8009, its description on 60000.
// Built from the notes of Firehose Remote (docs/protocol.md there, MIT), which were measured on real Fire TVs. It proves
// only that TVBeam sends what those notes say. It says nothing about a real TV.
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { certOf, makeCert } = require('./cert');
const { power } = require('./common');

const UUID = '0f1re000-0000-4000-8000-00000000mock';
const SIMPLE = ['home', 'back', 'menu', 'volume_up', 'volume_down', 'mute', 'power', 'sleep'];
const KEYED = ['dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'select'];

/**
 * quirks: volume false = no say over the volume · okFirst = how often "OK" comes before the token · wrong = what it says to a
 *         wrong code: 'ok' | 'words' | 'word' | 'status' (not known of real ones) · wakeMs = from the wake call until the API
 *         is there · wakes false = the API never comes · dialSleeps = deep sleep: 8009 is silent too
 *         keepAlive false = one request per connection · slowMs
 */
async function startFireTv({ host = '127.0.0.1', ports = {}, ...quirks } = {}) {
  const q = { volume: true, okFirst: 0, wrong: 'ok', wakeMs: 80, wakes: true, dialSleeps: false, keepAlive: true, slowMs: 0, ...quirks };
  let identity = certOf('Turnstile Server');
  const tokens = new Set();
  const tv = {
    keys: [], media: [], presses: [], codes: 0, code: '', clientName: '', idle: null, dark: false, dials: 0, received: 0, connections: 0, held: null, runaway: 0, opened: [],
  };
  let oks = 0;
  let heldFrom = 0;

  const say = (status, description) => [status, { description }];
  const act = (action, body) => {
    if (KEYED.includes(action) && body?.keyActionType === 'keyDown') {
      tv.held = action;
      heldFrom = Date.now();
      return say(200, 'OK');
    }
    if (KEYED.includes(action) && body?.keyActionType === 'keyUp') {
      if (tv.held === action) {
        const ms = Date.now() - heldFrom;
        tv.keys.push(action);
        tv.presses.push(ms);
        // A real one repeats a held key: more than about half a second runs on.
        if (ms > 500) tv.runaway++;
      }
      tv.held = null;
      return say(200, 'OK');
    }
    if (body || ![...SIMPLE, ...KEYED].includes(action)) return say(400, 'Bad request');
    tv.keys.push(action);
    if (action === 'sleep') tv.dark = true;
    else if (tv.dark && action === 'home') tv.dark = false;
    return say(200, 'OK');
  };
  /** [status, json] */
  const answer = (method, url, headers, body) => {
    const path = url.pathname.replace('/v1/', '');
    if (headers['x-api-key'] !== '0987654321') return say(403, 'Request unauthorized, missing api key');
    if (headers['content-type'] !== 'application/json') return say(415, 'Unsupported');
    if (path === 'FireTV/pin/display' && method === 'POST') {
      tv.codes++;
      tv.code = String(crypto.randomInt(10_000)).padStart(4, '0');
      tv.clientName = body.friendlyName;
      oks = 0;
      return say(200, 'OK');
    }
    if (path === 'FireTV/pin/verify' && method === 'POST') {
      if (body.pin !== tv.code) {
        return { ok: say(200, 'OK'), words: say(200, 'Invalid PIN'), word: say(200, 'InvalidPin'), status: say(400, 'Invalid PIN') }[q.wrong];
      }
      if (oks++ < q.okFirst) return say(200, 'OK');
      const token = crypto.randomBytes(5).toString('base64url');
      tokens.add(token);
      return say(200, token);
    }
    if (!tokens.has(headers['x-client-token'])) return say(403, 'Request unauthorized, missing client token');
    if (path === 'FireTV/status') return [200, { osVersion: '0', platformType: 'android' }];
    if (path === 'FireTV' && method === 'GET') {
      return [200, { isVolumeControlsSupported: q.volume, volumeCapabilityLevelOfSupport: q.volume ? 'Supported' : 'NotSupported', powerCapabilityLevelOfSupport: 'NotSupported' }];
    }
    if (path === 'FireTV' && method === 'POST') return act(url.searchParams.get('action'), body);
    if (path === 'media' && method === 'POST') {
      tv.media.push(url.searchParams.get('action') + (body ? `:${body.direction}` : ''));
      return say(200, 'OK');
    }
    return say(404, 'Not found');
  };

  const onApi = (req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      // Asleep: it takes the request and never says anything.
      if (tv.idle === 'silent') return;
      tv.received++;
      const [status, json] = answer(req.method, new URL(req.url, 'https://tv'), req.headers, raw ? JSON.parse(raw) : null);
      setTimeout(() => res.writeHead(status, { 'Content-Type': 'application/json', ...(q.keepAlive ? {} : { Connection: 'close' }) }).end(JSON.stringify(json)), q.slowMs);
    });
  };
  const awake = async () => {
    await plug.reopen('api', used.api);
    tv.idle = null;
  };
  const onDial = (req, res) => {
    if (q.dialSleeps && tv.idle) return;
    if (req.url !== '/apps/FireTVRemote') return void res.writeHead(404).end();
    if (req.method === 'POST') {
      tv.dials++;
      if (q.wakes) {
        setTimeout(awake, q.wakeMs);
      }
    }
    res.writeHead(req.method === 'POST' ? 201 : 200).end('<service><name>FireTVRemote</name><state>stopped</state></service>');
  };

  const plug = power(
    () => ({
      api: https.createServer({ key: identity.key, cert: identity.cert }, onApi).on('secureConnection', () => tv.connections++),
      dial: http.createServer(onDial),
      desc: http.createServer((_, res) => res.end('<root><device><friendlyName>Mom&#39;s Fire TV</friendlyName><manufacturer>Amazon</manufacturer></device></root>')),
    }),
    host,
  );
  let used = await plug.on(ports);

  return {
    tv, q, uuid: UUID,
    portMap: () => ({ ...(tv.idle === 'refused' ? {} : { 8080: used.api }), 8009: used.dial, 60000: used.desc }),
    /** Left alone for a while: `refused` = no longer listening, `silent` = listening without answering. */
    idle(how = 'refused') {
      tv.idle = how;
      if (how === 'refused') plug.close('api');
      plug.cut();
    },
    /** By its own remote. */
    awake,
    openBox: async () => {},
    closeBox: async () => {},
    forgetPhones: () => tokens.clear(),
    open: () => plug.open(),
    cut: () => plug.cut(),
    off: () => plug.off(),
    on: async () => void (used = await plug.on(used)),
    async newCertificate() {
      await plug.off();
      identity = makeCert('Turnstile Server');
      used = await plug.on(used);
    },
  };
}

module.exports = { startFireTv };
