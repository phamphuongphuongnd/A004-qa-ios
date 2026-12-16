/**
 * LG webOS TVs: finding and pairing. Registration, requests, text and the D-pad socket follow LG's own Connect SDK
 * (Apache-2.0): an unsigned manifest that only lists permissions, under this app's own name. The signed manifest that
 * circulates in other projects says the app is LG's; it is not used here. Never log what goes through: typed text, the key.
 */
import { fromUtf8 } from '../link/bytes';
import { LinkError, toRemoteError } from '../link/link';
import { WsRefused } from '../link/ws';
import {
  abortable, ALLOW_LIMIT_MS, APP_NAME, goodMacs, OPEN_LIMIT_MS, packSecret, readSecret, within, type RemoteDeps, type Secret,
} from '../shared';
import { RemoteError, type RemoteProvider } from '../types';
import { LgConnection } from './connection';
import { openWs, PLAIN, record, text, TLS } from './open';
import { Ssap, SsapError, type Payload } from './ssap';

const SECOND_SCREEN = 'urn:lge-com:service:webos-second-screen:1';
/** Only what the remote uses. */
const PERMISSIONS = [
  'LAUNCH', 'CONTROL_AUDIO', 'CONTROL_INPUT_MEDIA_PLAYBACK', 'CONTROL_POWER', 'READ_INSTALLED_APPS', 'CONTROL_INPUT_JOYSTICK', 'CONTROL_INPUT_TV',
  'READ_NETWORK_STATE', 'CONTROL_INPUT_TEXT', 'CONTROL_MOUSE_AND_KEYBOARD',
];
const idOf = (uuid: string) => uuid.replace(/^uuid:/i, '').toLowerCase();

/** TLS first; plain only where TLS is not offered, and never for a TV paired over TLS (its key would leave unprotected). */
async function openSsap(deps: RemoteDeps, ip: string, known: Secret | null, signal: AbortSignal): Promise<{ ssap: Ssap; secret: Secret }> {
  if (known) {
    try {
      return { ssap: new Ssap(await openWs(deps, { ip, port: known.tls ? TLS : PLAIN, path: '/' }, known, signal)), secret: known };
    } catch (e) {
      // LG's updates closed the plain port: a TV paired before that has to be paired again, over TLS.
      if (!known.tls && e instanceof LinkError && e.kind === 'refused') {
        const other = await deps.wire.open({ host: ip, port: TLS, tls: { pin: null } }, OPEN_LIMIT_MS, signal).catch(() => null);
        other?.close();
        if (other) throw new RemoteError('notPaired');
      }
      throw e;
    }
  }
  try {
    const ws = await openWs(deps, { ip, port: TLS, path: '/' }, { tls: true, pin: null }, signal);
    return { ssap: new Ssap(ws), secret: { tls: true, pin: ws.fingerprint } };
  } catch (e) {
    if (!(e instanceof LinkError) || (e.kind !== 'refused' && e.kind !== 'tls')) throw e;
    return { ssap: new Ssap(await openWs(deps, { ip, port: PLAIN, path: '/' }, {}, signal)), secret: { tls: false, pin: null } };
  }
}

const hello = (ssap: Ssap): Promise<Payload | null> =>
  ssap.ask({ type: 'hello', payload: { appId: 'com.mandaglobalvn.tvbeam', appName: APP_NAME } }, 2000).catch(() => null);

/** Resolves with the client key. `onPrompt` = the TV shows its question. */
function register(ssap: Ssap, token: string | undefined, limitMs: number, onPrompt: () => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      forget();
      reject(new RemoteError('timeout'));
    }, limitMs);
    const forget = ssap.open(
      {
        type: 'register',
        payload: {
          ...(token ? { 'client-key': token } : {}),
          pairingType: 'PROMPT',
          manifest: { manifestVersion: 1, localizedAppNames: { '': APP_NAME }, permissions: PERMISSIONS },
        },
      },
      (type, payload) => {
        if (type === 'registered') {
          clearTimeout(timer);
          forget();
          resolve(text(payload['client-key']) || token || '');
        } else if (payload.pairingType) onPrompt();
      },
      (e) => {
        clearTimeout(timer);
        reject(new RemoteError(e.code === -1 ? 'unreachable' : 'denied', e.message));
      },
    );
  });
}

async function macsOf(ssap: Ssap): Promise<string[]> {
  const p = await ssap.request('com.webos.service.connectionmanager/getinfo', undefined, 1500).catch(() => null);
  return goodMacs([record(p?.wiredInfo).macAddress, record(p?.wifiInfo).macAddress]);
}

const tag = (xml: string, name: string) =>
  (new RegExp(`<${name}>([^<]*)</${name}>`, 'i').exec(xml)?.[1] ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

export function createLgRemote(deps: RemoteDeps): RemoteProvider {
  const { net, http } = deps;

  /** The connection does not outlive a failure or a "cancelled". */
  async function during<T>(ssap: Ssap, signal: AbortSignal, work: Promise<T>): Promise<T> {
    try {
      return await abortable(work, signal);
    } catch (e) {
      ssap.close();
      throw e instanceof SsapError ? new RemoteError('unreachable', e.message) : e;
    }
  }
  const asRemote = (e: unknown, signal: AbortSignal): RemoteError => {
    if (signal.aborted) return new RemoteError('cancelled');
    return e instanceof WsRefused ? new RemoteError('unreachable', e.message) : toRemoteError(e);
  };

  return {
    brand: 'lg',

    async discover(onFound, signal) {
      if (!net.ssdpAvailable) return;
      const seen = new Set<string>();
      await net.ssdpSearch(
        [SECOND_SCREEN],
        ({ headers, ip }) => {
          const uuid = /^uuid:[^:]+/i.exec(headers.usn ?? '')?.[0];
          if (!uuid || seen.has(uuid) || !(headers.st ?? '').includes('webos-second-screen')) return;
          seen.add(uuid);
          void (async () => {
            let xml = '';
            const url = headers.location ?? '';
            // Only ever the TV that answered, not an address it names.
            if (url.startsWith(`http://${ip}:`) || url.startsWith(`http://${ip}/`)) {
              xml = await http({ method: 'GET', url, timeoutMs: 3000, signal }).then(
                (r) => (r.status === 200 ? fromUtf8(r.body) : ''),
                () => '',
              );
            }
            if (signal.aborted) return;
            const model = tag(xml, 'modelNumber') || tag(xml, 'modelName');
            onFound({ id: idOf(uuid), brand: 'lg', name: tag(xml, 'friendlyName') || 'LG TV', ...(model ? { model } : {}), ip });
          })();
        },
        signal,
      );
    },

    async probe(ip, signal) {
      try {
        const { ssap } = await openSsap(deps, ip, null, signal);
        const p = await during(ssap, signal, hello(ssap));
        ssap.close();
        const uuid = text(p?.deviceUUID);
        if (!p || (!uuid && text(p.deviceOS).toLowerCase() !== 'webos')) return null;
        return { id: uuid ? idOf(uuid) : `lg:${ip}`, brand: 'lg', name: 'LG TV', ip };
      } catch {
        return null;
      }
    },

    async pair(device, ui, signal) {
      try {
        const { ssap, secret } = await openSsap(deps, device.ip, null, signal);
        const work = async () => {
          await hello(ssap);
          const token = await register(ssap, undefined, ALLOW_LIMIT_MS, () => ui.onPrompt());
          const macs = await macsOf(ssap);
          ssap.close();
          return packSecret({ ...secret, token, macs });
        };
        return await during(ssap, signal, work());
      } catch (e) {
        throw asRemote(e, signal);
      }
    },

    async connect(device, packed, signal) {
      const known = readSecret(packed);
      if (!known.token) throw new RemoteError('notPaired');
      try {
        const { ssap } = await openSsap(deps, device.ip, known, signal);
        const work = async () => {
          await hello(ssap);
          // Asking again = the key is no longer good. Hanging up takes the question off the TV.
          let onAsked = () => {};
          const asked = new Promise<never>((_, reject) => (onAsked = () => reject(new RemoteError('notPaired'))));
          const token = await Promise.race([register(ssap, known.token, 8000, () => onAsked()), asked]).catch((e: unknown) => {
            throw e instanceof RemoteError && e.code === 'denied' ? new RemoteError('notPaired') : e;
          });
          const secret = { ...known, token };
          const connection = new LgConnection(device, ssap, deps, secret);
          await within(connection.learn(), 1500);
          if (token !== known.token) deps.onSecret?.(device, packSecret(secret));
          if (!known.macs?.length) {
            void macsOf(ssap).then((macs) => {
              if (macs.length) deps.onSecret?.(device, packSecret({ ...secret, macs }));
            });
          }
          return connection;
        };
        return await during(ssap, signal, work());
      } catch (e) {
        throw asRemote(e, signal);
      }
    },
  };
}
