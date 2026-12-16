/**
 * Fire TV (sticks, boxes and TVs with it): finding and pairing. See api.ts for where this comes from; brands.ts to switch
 * this maker off.
 */
import { fromUtf8 } from '../link/bytes';
import { toRemoteError } from '../link/link';
import { abortable, APP_NAME, goodMacs, packSecret, pause, readSecret, xmlTag, type RemoteDeps } from '../shared';
import { RemoteError, type PairingUi, type RemoteDevice, type RemoteProvider } from '../types';
import { dial, FireTvApi, isIdle } from './api';
import { FireTvConnection, readNoVolume } from './connection';

/** Also answered by TVs of other makers: `dial` tells which are Fire TVs. */
const SSDP = 'urn:dial-multiscreen-org:service:dial:1';
/** iPhone, which has no multicast of its own. */
const BONJOUR = '_amzn-wplay._tcp';
const CODE = { length: 4, digitsOnly: true };
/** "OK" = taken, the token is not made yet. */
const OK_TRIES = 3;
const OK_PAUSE_MS = 1000;
/** A TV that is there but does not start its service: "can't reach" for this long, not a remote without effect. */
const STUCK_MS = 60_000;

interface Seen {
  id: string;
  ip: string;
  /** Of its own description: SSDP says where it is, Bonjour says the name itself. */
  location?: string;
  name?: string;
  mac?: string;
}

export function createFireTvRemote(deps: RemoteDeps): RemoteProvider {
  const { net, http } = deps;
  const stuck = new Map<string, number>();

  function look(onSeen: (s: Seen) => void, signal: AbortSignal): Promise<void> {
    if (!net.ssdpAvailable) {
      return net.mdnsBrowse(BONJOUR, (s) => onSeen({ id: (s.txt.u || s.name).toLowerCase(), ip: s.ip, name: s.txt.n || s.name, mac: s.txt.c }), signal);
    }
    return net.ssdpSearch(
      [SSDP],
      ({ headers, ip }) => {
        const id = /^uuid:([^:]+)/i.exec(headers.usn ?? '')?.[1]?.toLowerCase();
        if (id && headers.st === SSDP) onSeen({ id, ip, location: headers.location, mac: /MAC=([0-9a-f:-]{17})/i.exec(headers.wakeup ?? '')?.[1] });
      },
      signal,
    );
  }
  async function describe({ id, ip, location = '', name = '' }: Seen, signal: AbortSignal): Promise<RemoteDevice> {
    // Only ever the TV that answered, not an address it names.
    if (!name && location.startsWith(`http://${ip}:`)) {
      name = await http({ method: 'GET', url: location, timeoutMs: 3000, signal }).then(
        (r) => (r.status === 200 ? xmlTag(fromUtf8(r.body), 'friendlyName') : ''),
        () => '',
      );
    }
    return { id, brand: 'firetv', name: name.trim() || 'Fire TV', ip };
  }

  /** false = not this code: the TV is asked to show one again. */
  async function verify(api: FireTvApi, pin: string, signal: AbortSignal): Promise<boolean> {
    for (let left = OK_TRIES; left > 0; left--) {
      const r = await api.askAwake('POST', 'FireTV/pin/verify', { pin });
      if (r.status >= 500) throw new RemoteError('unknown', `status ${r.status}`);
      if (r.status < 200 || r.status >= 300) return false;
      const said = description(r.body);
      if (said !== 'OK') {
        // What it says to a wrong code is not known. A token is one word, and opens the door.
        if (!said || said.length > 512 || /[\s\p{Cc}]/u.test(said)) return false;
        api.token = said;
        const proof = await api.askAwake('GET', 'FireTV');
        if (proof.status !== 401 && proof.status !== 403) return true;
        api.token = null;
        return false;
      }
      if (left > 1) await abortable(pause(OK_PAUSE_MS), signal);
    }
    return false;
  }
  async function pairWith(api: FireTvApi, ui: PairingUi, signal: AbortSignal): Promise<void> {
    for (let wrong = false; ; wrong = true) {
      const shown = await api.askAwake('POST', 'FireTV/pin/display', { friendlyName: APP_NAME });
      if (shown.status < 200 || shown.status >= 300) throw new RemoteError('denied', `status ${shown.status}`);
      let pin = '';
      // A code of another length is a slip: nothing for the TV to count.
      for (let again = wrong; !/^\d{4}$/.test(pin); again = true) pin = (await abortable(ui.askCode(again, CODE), signal)).replace(/\s/g, '');
      if (await verify(api, pin, signal)) return;
    }
  }

  return {
    brand: 'firetv',

    async discover(onFound, signal) {
      const seen = new Set<string>();
      await look((s) => {
        if (seen.has(s.ip)) return;
        seen.add(s.ip);
        void (async () => {
          if (!(await dial(http, s.ip, 'GET', signal))) return;
          const device = await describe(s, signal);
          if (!signal.aborted) onFound(device);
        })();
      }, signal);
    },

    async probe(ip, signal) {
      if (!(await dial(http, ip, 'GET', signal))) return null;
      // Its id and name come from the search only; a phone that cannot search knows it by the address.
      const end = new AbortController();
      const stop = () => end.abort();
      signal.addEventListener('abort', stop);
      const timer = setTimeout(stop, 2500);
      let said: Seen = { id: `ip:${ip}`, ip };
      await look((s) => {
        if (s.ip !== ip) return;
        said = s;
        stop();
      }, end.signal).catch(() => {});
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      return describe(said, signal);
    },

    async pair(device, ui, signal) {
      const api = new FireTvApi(deps, device.ip, null, null);
      // Its address for waking is only heard while it is awake, as now; until the code is typed there is time to listen.
      const heard = new Set<string>();
      const listening = new AbortController();
      const stop = () => {
        listening.abort();
        api.close();
      };
      signal.addEventListener('abort', stop);
      look((s) => s.ip === device.ip && goodMacs([s.mac]).forEach((m) => heard.add(m)), listening.signal).catch(() => {});
      try {
        await abortable(pairWith(api, ui, signal), signal);
        stuck.delete(device.id);
        // Two answers that disagree: one of them is not from the TV.
        return packSecret({ tls: true, pin: api.fingerprint, token: api.token!, macs: heard.size === 1 ? [...heard] : [] });
      } catch (e) {
        throw signal.aborted ? new RemoteError('cancelled') : toRemoteError(e);
      } finally {
        signal.removeEventListener('abort', stop);
        stop();
      }
    },

    async connect(device, packed, signal) {
      const known = readSecret(packed);
      if (!known.token || !known.pin) throw new RemoteError('notPaired');
      const api = new FireTvApi(deps, device.ip, known.pin, known.token);
      const stop = () => api.close();
      signal.addEventListener('abort', stop);
      try {
        // null = idle. It is not woken for this: opening the remote must not turn a TV on.
        const r = await api.ask('GET', 'FireTV').catch((e: unknown) => {
          if (!isIdle(e)) throw e;
          return null;
        });
        if (r && (r.status === 401 || r.status === 403)) throw new RemoteError('notPaired');
        if (r) stuck.delete(device.id);
        else {
          const since = stuck.get(device.id);
          if (since !== undefined && Date.now() - since < STUCK_MS) throw new RemoteError('unreachable');
          if (!(await dial(http, device.ip, 'GET', signal))) throw new RemoteError('unreachable');
        }
        if (signal.aborted) throw new RemoteError('cancelled');
        const before = !!known.noVolume;
        const said = r?.status === 200 ? readNoVolume(r.body) : null;
        const keep = (noVolume: boolean) => deps.onSecret?.(device, packSecret({ ...known, noVolume }));
        if (said !== null && said !== before) keep(said);
        return new FireTvConnection(device, api, known.macs ?? [], { noVolume: said ?? before, asked: said !== null }, {
          noVolume: keep,
          stuck: () => stuck.set(device.id, Date.now()),
        });
      } catch (e) {
        api.close();
        throw signal.aborted ? new RemoteError('cancelled') : toRemoteError(e);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
  };
}

function description(body: string): string {
  try {
    const d = (JSON.parse(body) as { description?: unknown } | null)?.description;
    return typeof d === 'string' ? d : '';
  } catch {
    return '';
  }
}
