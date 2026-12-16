// Mock Roku: the External Control Protocol on port 8060, as Roku's page describes it (read 2026-12-16).
// It proves only that TVBeam sends what docs/lanes/L5.md says a Roku expects. It says nothing about a real one.
const http = require('node:http');
const { power } = require('./common');

// `PowerOn` is not on Roku's page; other projects send it. A key that is not here answers 400.
const KEYS = new Set([
  'Home', 'Rev', 'Fwd', 'Play', 'Select', 'Left', 'Right', 'Down', 'Up', 'Back', 'InstantReplay', 'Info', 'Backspace', 'Search', 'Enter',
  'VolumeDown', 'VolumeMute', 'VolumeUp', 'PowerOff', 'PowerOn', 'ChannelUp', 'ChannelDown',
]);
const APPS = [['12', 'Netflix'], ['837', 'YouTube'], ['tvinput.hdmi1', 'Blu-ray &amp; DVD']];

/**
 * quirks: tv false = a player on an ordinary TV · volume / power = that player may control its TV · limited = "Control by
 *         mobile apps" keeps phones out · refusal = the number it answers then · quiet = only the keys show it, not the icon
 *         apps false = does not tell its apps · wol false · jitterMs = each request takes another time · serial
 */
async function startRoku({ host = '127.0.0.1', ports = {}, ...quirks } = {}) {
  const q = {
    tv: true, volume: false, power: false, limited: false, refusal: 403, quiet: false, apps: true, wol: true, jitterMs: 0, slowMs: 0, serial: 'X0MOCKA004', ...quirks,
  };
  const tv = { keys: [], box: null, opened: [], requests: [], prompts: 0, on: true, received: 0, together: 0 };
  let running = 0;

  const info = () => `<?xml version="1.0" encoding="UTF-8" ?>
<device-info>
  <serial-number>${q.serial}</serial-number>
  <vendor-name>${q.tv ? 'TCL' : 'Roku'}</vendor-name>
  <model-name>${q.tv ? '55S20' : 'Roku 3'}</model-name>
  ${q.tv ? '<is-tv>true</is-tv>' : ''}
  <wifi-mac>d4:ab:cd:00:00:01</wifi-mac>
  <friendly-device-name>TCL•Roku TV - ${q.serial}</friendly-device-name>
  <user-device-name>Bed &amp; Breakfast</user-device-name>
  <power-mode>${tv.on ? 'PowerOn' : 'Ready'}</power-mode>
  ${q.volume ? '<supports-audio-volume-control>true</supports-audio-volume-control>' : ''}
  ${q.power ? '<supports-tv-power-control>true</supports-tv-power-control>' : ''}
  <supports-wake-on-wlan>${q.wol}</supports-wake-on-wlan>
</device-info>`;

  /** [status, text] */
  const answer = (method, path) => {
    if (method === 'GET') {
      if (path === '/query/device-info') return [200, info()];
      if (path === '/query/apps') return q.apps ? [200, `<apps>${APPS.map(([id, name]) => `<app id="${id}" type="appl" version="1.0">${name}</app>`).join('\n')}</apps>`] : [404];
      if (path.startsWith('/query/icon/')) return q.limited && !q.quiet ? [q.refusal] : [200, 'picture'];
      return [404];
    }
    const [, what, name] = /^\/(keypress|launch)\/(.+)$/s.exec(path) ?? [];
    if (what === 'launch') {
      if (!APPS.some(([id]) => id === name)) return [404];
      tv.opened.push(name);
      return [200];
    }
    if (what !== 'keypress') return [404];
    if (q.limited) return [q.refusal];
    if (name.startsWith('Lit_')) {
      const c = name.slice(4);
      if ([...c].length !== 1) return [400];
      if (tv.box !== null) tv.box += c;
      return [200];
    }
    if (!KEYS.has(name)) return [400];
    if (name === 'Backspace') tv.box = tv.box && [...tv.box].slice(0, -1).join('');
    else if (name === 'Enter') tv.keys.push('(enter)');
    else tv.keys.push(name);
    if (name === 'PowerOff') tv.on = false;
    if (name === 'PowerOn') tv.on = true;
    return [200];
  };

  const plug = power(
    () => ({
      ecp: http.createServer((req, res) => {
        tv.received++;
        tv.together = Math.max(tv.together, ++running);
        const path = decodeURIComponent(req.url);
        tv.requests.push(`${req.method} ${path}`);
        req.resume();
        setTimeout(() => {
          running--;
          const [status, text = ''] = answer(req.method, path);
          res.writeHead(status, { 'Content-Type': 'text/xml; charset=utf-8', Connection: 'close' }).end(text);
        }, q.slowMs + Math.random() * q.jitterMs);
      }),
    }),
    host,
  );
  let used = await plug.on(ports);

  return {
    tv, q,
    portMap: () => ({ 8060: used.ecp }),
    openBox: async (text = '') => void (tv.box = text),
    closeBox: async () => void (tv.box = null),
    forgetPhones: () => {},
    open: () => plug.open(),
    cut: () => plug.cut(),
    off: () => plug.off(),
    on: async () => void (used = await plug.on(used)),
    /** It has none. */
    newCertificate: async () => {},
  };
}

module.exports = { startRoku };
