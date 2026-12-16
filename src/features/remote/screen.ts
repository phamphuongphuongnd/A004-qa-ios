/** S-23 without a look. Call it only when `remotesReady()` (src/startup/wiring.ts) says so. */
import { useState } from 'react';

import { db, getDevice, hideBetaNote, setRemoteMode, useLive } from '@/db';
import { BRAND_BETA, remotes, useRemote, useRemoteScreen, type RemoteFeatures } from '@/remotes';
import { router } from '@/services/router';

import { remoteName } from './names';
import { remoteLayout, remoteView, usualFeatures } from './view';

export const openAddTv = () => router.push('/remote/add');
/** "Pair": S-24 starts with this TV at once. */
export const openPairAgain = (id: string) => router.push({ pathname: '/remote/add', params: { tv: id } });

export function useRemoteTab() {
  useRemoteScreen();
  const current = useRemote((s) => s.current);
  const view = useRemote(remoteView);
  const connected = useRemote((s) => s.status === 'connected');
  const features = useRemote((s) => s.features);
  const canWake = useRemote((s) => s.canWake);
  const id = current?.id ?? null;
  const row = useLive(() => (id ? getDevice(db, id) : null), [id], ['devices']);

  // While it reconnects the buttons stay as this TV had them, dimmed: they do not jump about.
  const [seen, setSeen] = useState<{ id: string; features: RemoteFeatures } | null>(null);
  if (id && features && (seen?.id !== id || seen.features !== features)) setSeen({ id, features });
  const has = features ?? (seen && seen.id === id ? seen.features : current ? usualFeatures(current.device.brand) : null);

  const beta = !!current && BRAND_BETA[current.device.brand];
  const mode = row?.remoteMode ?? 'buttons';
  return {
    view,
    id,
    brand: current?.device.brand ?? null,
    name: current ? remoteName(row, current.device) : '',
    /** "Connected" and bright buttons; false = "Connecting…" and dimmed ones (they say so when tapped). */
    connected,
    features: has,
    layout: has ? remoteLayout(has) : null,
    beta,
    /** The yellow note with ✕: gone for good for this TV. */
    betaNote: beta && !!row && !row.betaNoteHidden,
    hideBeta: () => id && hideBetaNote(db, id),
    mode,
    /** "Touchpad" / "Buttons", remembered for each TV. */
    switchMode: () => id && setRemoteMode(db, id, mode === 'buttons' ? 'touchpad' : 'buttons'),
    canWake,
    retry: () => remotes().retry(),
    wake: () => remotes().wake(),
    pairAgain: () => id && openPairAgain(id),
  };
}
