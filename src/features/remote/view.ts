/**
 * What the Remote tab shows (product.md §3.11, S-23), worked out from the remote's state. Pure: no React, no phone.
 */
import type { RemoteBrand, RemoteFeatures, RemoteKey, RemoteSnapshot } from '@/remotes';
import { REMOTE_KEYS } from '@/remotes/types';

/**
 * `empty` = "Control your TV from here" · `noWifi` = E-01 · `remote` = the buttons (dimmed while not `connected`) ·
 * `lost` = "Can't reach …" · `turningOn`, `turnOnFailed` = after "Turn on TV" · `pairAgain` = "… needs to be paired again." ·
 * `blocked` = the TV's own setting keeps phones out: the guide of S-24 with "Try again".
 */
export type RemoteView = 'empty' | 'noWifi' | 'remote' | 'lost' | 'turningOn' | 'turnOnFailed' | 'pairAgain' | 'blocked';

export function remoteView(s: Pick<RemoteSnapshot, 'current' | 'status' | 'noWifi' | 'wake'>): RemoteView {
  if (!s.current || s.status === 'none') return 'empty';
  if (s.noWifi) return 'noWifi';
  if (s.status === 'connected') return 'remote';
  if (s.status === 'needsPairing') return 'pairAgain';
  if (s.status === 'blocked') return 'blocked';
  // Before `status`, which moves between "connecting" and "unreachable" while the TV starts.
  if (s.wake) return s.wake.phase === 'waiting' ? 'turningOn' : 'turnOnFailed';
  return s.status === 'unreachable' ? 'lost' : 'remote';
}

export type RemoteTool = 'mode' | 'keyboard' | 'apps' | 'numbers';

/** Which groups of buttons this TV has. What is false is hidden, and the others take its room; nothing is drawn dead. */
export interface RemoteLayout {
  power: boolean;
  volume: boolean;
  mute: boolean;
  channel: boolean;
  menu: boolean;
  media: boolean;
  /** The row of tools, in order. `mode` = "Touchpad" / "Buttons". */
  tools: RemoteTool[];
}

const CHANNELS: readonly RemoteKey[] = ['channelUp', 'channelDown'];
const NUMBERS = REMOTE_KEYS.filter((k) => k.startsWith('num'));
const ROKU_BOX_HAS_NOT: readonly RemoteKey[] = ['power', 'volumeUp', 'volumeDown', 'mute', ...CHANNELS, ...NUMBERS];
const without = (gone: readonly RemoteKey[]): ReadonlySet<RemoteKey> => new Set(REMOTE_KEYS.filter((k) => !gone.includes(k)));

/** Until the TV has said what it has: what its maker's TVs usually have (table in product.md S-23). */
export function usualFeatures(brand: RemoteBrand): RemoteFeatures {
  switch (brand) {
    case 'roku':
      return { keys: without(ROKU_BOX_HAS_NOT), text: 'blind', apps: 'popular' };
    case 'firetv':
      return { keys: without([...CHANNELS, ...NUMBERS]), text: 'none', apps: 'none' };
    case 'samsung':
    case 'lg':
    case 'androidtv':
      return { keys: without([]), text: 'blind', apps: 'popular' };
  }
}

export function remoteLayout({ keys, text, apps }: RemoteFeatures): RemoteLayout {
  const tools: RemoteTool[] = ['mode'];
  if (text !== 'none') tools.push('keyboard');
  if (apps !== 'none') tools.push('apps');
  if (keys.has('num0')) tools.push('numbers');
  return {
    power: keys.has('power'),
    volume: keys.has('volumeUp'),
    mute: keys.has('mute'),
    channel: keys.has('channelUp'),
    menu: keys.has('menu'),
    media: keys.has('playPause'),
    tools,
  };
}
