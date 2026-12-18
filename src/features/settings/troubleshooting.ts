/** S-27: seven headings, one open at a time, each with "Test my TV" at its end. */
import { useState } from 'react';

import { t } from '@/i18n';

/** Texts by name, so that a missing one fails the type check. Opened from an error: `/troubleshooting?open=remote`. */
const TROUBLES = [
  ['notFound', () => [t('settings:s27.notFound.awake'), t('settings:s27.notFound.sameWifi'), t('settings:s27.notFound.guest'), t('settings:s27.notFound.restart')]],
  ['wontPlay', () => [t('settings:s27.wontPlay.test'), t('settings:s27.wontPlay.phone'), t('settings:s27.wontPlay.browser')]],
  ['disconnects', () => [t('settings:s27.disconnects.router'), t('settings:s27.disconnects.band'), t('settings:s27.disconnects.battery'), t('settings:s27.disconnects.restart')]],
  ['noSound', () => [t('settings:s27.noSound.muted'), t('settings:s27.noSound.speakers'), t('settings:s27.noSound.format')]],
  ['iphone', () => [t('settings:s27.iphone.keepOpen'), t('settings:s27.iphone.airplay')]],
  ['remote', () => [t('settings:s27.remote.sameWifi'), t('settings:s27.remote.pair'), t('settings:s27.remote.roku')]],
  ['drive', () => [t('settings:s27.drive.cloud'), t('settings:s27.drive.download')]],
] as const;
export type Trouble = (typeof TROUBLES)[number][0];

export const troubles = (): { id: Trouble; title: string; steps: string[] }[] => TROUBLES.map(([id, steps]) => ({ id, title: t(`settings:s27.${id}.title`), steps: steps() }));

/** The first one is open to begin with, as drawn. A tap on the open one closes it. */
export function useTroubles(wanted?: string) {
  const list = troubles();
  const [open, setOpen] = useState<Trouble | null>(() => list.find((x) => x.id === wanted)?.id ?? list[0]!.id);
  // The page is already there and an error asks for another heading (`?open=remote` again): that one opens.
  const [asked, setAsked] = useState(wanted);
  if (asked !== wanted) {
    setAsked(wanted);
    const id = list.find((x) => x.id === wanted)?.id;
    if (id) setOpen(id);
  }
  return { list, open, toggle: (id: Trouble) => setOpen((now) => (now === id ? null : id)) };
}
