/** "Your remotes" (S-23): the TVs that are paired, changing to another one, "Forget". */
import { db, deviceName, forgetDevice, getDevice, listDevices, useLive, type DeviceRow } from '@/db';
import { remoteBrands, remotes, useRemote, type RemoteDevice } from '@/remotes';

import { deviceKind } from './names';

export interface RemoteLine {
  id: string;
  name: string;
  /** "Samsung", "Google TV". */
  kind: string;
  /** ✓ */
  current: boolean;
}
type PairedRow = DeviceRow & { remote: RemoteDevice };

/** Last used first. TVs of a maker that is switched off (brands.ts) are left out. */
export function pairedTvs(rows: readonly DeviceRow[]): PairedRow[] {
  const on = new Set(remoteBrands());
  return rows.filter((d): d is PairedRow => !!d.remote && on.has(d.remote.brand));
}

export function useYourRemotes(): { lines: RemoteLine[]; select: (id: string) => void } {
  const rows = useLive(() => pairedTvs(listDevices(db)), [], ['devices']);
  const currentId = useRemote((s) => s.current?.id ?? null);
  return {
    lines: rows.map((d) => ({ id: d.id, name: deviceName(d), kind: deviceKind(d.remote), current: d.id === currentId })),
    select: (id) => remotes().select(id),
  };
}

/** Another paired TV takes the place of a forgotten one: "Control your TV from here" is for people who have none. */
function takeAnother(): void {
  if (remotes().getSnapshot().current) return;
  const next = pairedTvs(listDevices(db))[0];
  if (next) remotes().select(next.id);
}

/** "Forget" in "Your remotes": casting to this TV stays. */
export async function forgetRemote(id: string): Promise<void> {
  await remotes().forget(id);
  takeAnother();
}

/** "Forget this TV" in Settings: everything, with the remote and its secret. `remoteOn` = remotesReady(). */
export async function forgetTv(id: string, remoteOn: boolean): Promise<void> {
  // The secret first: it is found by this id.
  if (remoteOn && getDevice(db, id)?.remote) await remotes().forgetSecret(id);
  forgetDevice(db, id, 'all');
  if (remoteOn) takeAnother();
}
