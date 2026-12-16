/**
 * Roku players and Roku TVs: the External Control Protocol, HTTP on port 8060, as Roku documents it
 * (developer.roku.com/dev/docs/external-control-api). No pairing; "Control by mobile apps" must be on "Enabled" on the
 * device. Roku's own text says these commands may not be sent from mobile apps: see docs/lanes/L5.md, and brands.ts to
 * switch this maker off.
 */
import { goodMacs, packSecret, xmlTag, type RemoteDeps } from '../shared';
import { RemoteError, type RemoteDevice, type RemoteProvider } from '../types';
import { RokuConnection } from './connection';
import { ecp, readInfo, type Ecp } from './ecp';

const SEARCH = 'roku:ecp';

/**
 * Before the first key: is this phone let in? Reading an icon needs the same "Enabled" as the keys and changes nothing on
 * the screen. Any other answer (the app is not there…) is no proof either way: then the first key tells.
 */
async function mustBeAllowed(ask: Ecp, signal: AbortSignal): Promise<void> {
  const { status } = await ask('GET', 'query/icon/12', signal);
  if (status === 401 || status === 403) throw new RemoteError('blocked');
}

function describe(info: string, ip: string): RemoteDevice {
  const model = xmlTag(info, 'friendly-model-name') || xmlTag(info, 'model-name');
  return {
    id: (xmlTag(info, 'serial-number') || xmlTag(info, 'device-id') || `ip:${ip}`).toLowerCase(),
    brand: 'roku',
    name: xmlTag(info, 'user-device-name') || xmlTag(info, 'friendly-device-name') || model || 'Roku',
    ...(model ? { model } : {}),
    ip,
  };
}

export function createRokuRemote({ net, http }: RemoteDeps): RemoteProvider {
  return {
    brand: 'roku',

    async discover(onFound, signal) {
      if (!net.ssdpAvailable) return;
      const seen = new Set<string>();
      await net.ssdpSearch(
        [SEARCH],
        ({ headers, ip }) => {
          if (seen.has(ip) || headers.st !== SEARCH) return;
          seen.add(ip);
          readInfo(ecp(http, ip), signal).then(
            (info) => {
              if (info && !signal.aborted) onFound(describe(info, ip));
            },
            () => seen.delete(ip),
          );
        },
        signal,
      );
    },

    async probe(ip, signal) {
      const info = await readInfo(ecp(http, ip), signal).catch(() => null);
      return info ? describe(info, ip) : null;
    },

    /** Nothing to type and nothing shown on the TV: only finds out whether it lets this phone in. */
    async pair(device, _ui, signal) {
      const ask = ecp(http, device.ip);
      const info = await readInfo(ask, signal);
      if (!info) throw new RemoteError('unreachable');
      await mustBeAllowed(ask, signal);
      const wakes = xmlTag(info, 'supports-wake-on-wlan') === 'true';
      return packSecret({ macs: wakes ? goodMacs([xmlTag(info, 'wifi-mac'), xmlTag(info, 'ethernet-mac')]) : [] });
    },

    async connect(device, _secret, signal) {
      const ask = ecp(http, device.ip);
      const info = await readInfo(ask, signal);
      // Another device may have this address now: no keys to a stranger.
      if (!info || describe(info, device.ip).id !== device.id) throw new RemoteError('unreachable');
      await mustBeAllowed(ask, signal);
      const apps = await ask('GET', 'query/apps', signal);
      return new RokuConnection(device, ask, info, apps.status === 200 ? apps.text : '');
    },
  };
}
