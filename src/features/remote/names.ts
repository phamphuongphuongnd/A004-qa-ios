/** Names of makers and TVs as the Remote tab writes them. */
import { deviceName, type DeviceRow } from '@/db';
import { t } from '@/i18n';
import type { RemoteBrand, RemoteDevice, RemoteErrorCode } from '@/remotes';

export const brandName = (brand: RemoteBrand): string => t(`remote:s24.brands.${brand}`);

/** The line under a found TV. Android TV and Google TV speak the same; only the name can tell them apart. */
export function deviceKind(d: Pick<RemoteDevice, 'brand' | 'name' | 'model'>): string {
  const google = d.brand === 'androidtv' && /google|chromecast/i.test(`${d.model ?? ''} ${d.name}`);
  return google ? t('remote:s24.brands.googletv') : brandName(d.brand);
}

/** The person's own name for it, else what the TV calls itself. */
export const remoteName = (row: DeviceRow | null | undefined, device: Pick<RemoteDevice, 'name'>): string => (row ? deviceName(row) : device.name);

/** "Roku is blocking remote apps" has its own steps; the others share one guide. */
export function blockedText(brand: RemoteBrand): { title: string; body: string } {
  const where = brand === 'roku' ? 'blockedRoku' : 'blocked';
  return { title: t(`remote:s24.${where}.title`), body: t(`remote:s24.${where}.body`) };
}

/** Why pairing ended (S-24 step 5 to 7). What is left over reads like a TV that does not answer. */
export function pairingError(brand: RemoteBrand, code: RemoteErrorCode | null): { title: string; body: string } {
  if (code === 'blocked') return blockedText(brand);
  const why = code === 'denied' || code === 'notPaired' ? 'denied' : 'timeout';
  return { title: t(`remote:s24.${why}.title`), body: t(`remote:s24.${why}.body`) };
}
