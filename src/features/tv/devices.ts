/** Who can be found, and the words for it (S-10). */
import { db, listDevices } from '@/db';
import { lanNetwork } from '@/net';
import { t } from '@/i18n';
import { attempt, lazy } from '@/startup/lazy';
import { noNetwork } from '@/startup/spares';
import type { TvLine } from '@/state';
import { castProvider } from '@/targets/cast';
import { dlnaProvider } from '@/targets/dlna';
import type { TargetKind, TargetProvider } from '@/targets/types';

import { TvSearch } from './search';

/** Made when S-10 opens for the first time. A part that is broken on this phone is left out (src/startup/lazy.ts). */
export const tvSearch = lazy(
  'tv search',
  () =>
    new TvSearch({
      providers: [attempt('cast', () => castProvider, null), attempt('dlna', () => dlnaProvider, null)].filter((p): p is NonNullable<typeof p> => !!p) as TargetProvider[],
      network: attempt('network', lanNetwork, noNetwork),
      known: () => listDevices(db).flatMap((d) => d.targets),
    }),
  new TvSearch({ providers: [], network: noNetwork, known: () => [] }),
);

/** iPhone without Apple's permission for multicast (docs/adr/0002). */
export const canFindDlna = () => attempt('network', () => lanNetwork().ssdpAvailable, false);

export const kindName = (kind: TargetKind) => t(`casting:s10.kind.${kind}`);
/** "Google Cast", "DLNA", "Cast + DLNA". */
export function waysOf({ targets }: Pick<TvLine, 'targets'>): string {
  const kinds = targets.map((x) => x.kind).filter((k) => k !== 'browser');
  return kinds.includes('cast') && kinds.includes('dlna') ? t('casting:s10.kind.castDlna') : kinds[0] ? kindName(kinds[0]) : '';
}

/** "192.168.1.30"; a comma comes from keyboards that have no dot. null = not an address. */
export function parseIp(text: string): string | null {
  const parts = text.trim().replace(/,/g, '.').split('.');
  const ok = parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && +p <= 255) && +parts[0]! > 0;
  return ok ? parts.map(Number).join('.') : null;
}
