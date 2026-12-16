/**
 * Android TV / Google TV, "Remote v2": port 6466, protobuf over TLS with a certificate of each side. Google publishes the
 * pairing part only; the remote messages follow other open projects (docs/lanes/L5.md). Never log what goes through:
 * it carries typed text.
 */
import { LinkError, toRemoteError, type Link } from '../link/link';
import { abortable, OPEN_LIMIT_MS, packSecret, readSecret, type RemoteDeps } from '../shared';
import { RemoteError, type RemoteDevice, type RemoteProvider } from '../types';
import { androidTvSubject } from './certificate';
import { AndroidTvConnection } from './connection';
import { pairWithCode, PAIR_PORT } from './pairing';
import { Session } from './session';

const REMOTE_PORT = 6466;
const SERVICE = '_androidtvremote2._tcp';

export function createAndroidTvRemote(deps: RemoteDeps): RemoteProvider {
  const { wire, net } = deps;

  async function enter(device: RemoteDevice, pin: string | null, signal: AbortSignal): Promise<AndroidTvConnection> {
    let link: Link;
    try {
      link = await wire.open({ host: device.ip, port: REMOTE_PORT, tls: { pin, identity: true } }, OPEN_LIMIT_MS, signal);
    } catch (e) {
      // It refuses a phone it does not know while the secure link is being made…
      throw e instanceof LinkError && e.kind === 'tls' ? new RemoteError('notPaired') : toRemoteError(e);
    }
    const connection = new AndroidTvConnection(device, new Session(link));
    try {
      const how = await abortable(connection.ready(5000), signal);
      // …or right after it (TLS 1.3): the link ends before the first message.
      if (how !== 'ready') throw new RemoteError(how === 'ended' ? 'notPaired' : 'timeout');
      return connection;
    } catch (e) {
      connection.close();
      throw toRemoteError(e);
    }
  }

  return {
    brand: 'androidtv',

    async discover(onFound, signal) {
      await net.mdnsBrowse(
        SERVICE,
        (s) => {
          const mac = s.txt.bt?.toLowerCase();
          onFound({ id: mac || `name:${s.name}`, brand: 'androidtv', name: s.name.trim() || 'Android TV', ip: s.ip });
        },
        signal,
      );
    },

    async probe(ip, signal) {
      try {
        // Its certificate says who it is; nothing is asked, so the TV shows nothing.
        const link = await wire.open({ host: ip, port: PAIR_PORT, tls: { pin: null, identity: true } }, OPEN_LIMIT_MS, signal);
        link.close();
        const who = androidTvSubject(link.certificate!);
        return who && { id: who.mac ?? `ip:${ip}`, brand: 'androidtv', name: who.name || 'Android TV', ip };
      } catch {
        return null;
      }
    },

    async pair(device, ui, signal) {
      try {
        await pairWithCode(wire, device.ip, ui, signal);
        // Proves the pairing, and keeps the certificate of the port the remote will use.
        for (let left = 3; ; left--) {
          try {
            const connection = await enter(device, null, signal);
            const pin = connection.fingerprint;
            connection.close();
            return packSecret({ tls: true, pin });
          } catch (e) {
            if (signal.aborted || left <= 1) throw e;
            await new Promise((r) => setTimeout(r, 500));
          }
        }
      } catch (e) {
        throw signal.aborted ? new RemoteError('cancelled') : toRemoteError(e);
      }
    },

    async connect(device, packed, signal) {
      const { pin } = readSecret(packed);
      // Without it any device could pose as the TV.
      if (!pin) throw new RemoteError('notPaired');
      return enter(device, pin, signal);
    },
  };
}
