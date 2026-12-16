/** "Saved TVs" (S-26) without a look, and the name box "Rename this TV" that S-23 and S-10 use too. */
import { useState } from 'react';

import { db, deviceName, listDevices, renameDevice, useLive, type DeviceRow } from '@/db';
import { forgetTv } from '@/features/remote/list';
import { t } from '@/i18n';
import { remotesReady } from '@/startup/wiring';
import type { TargetDevice } from '@/targets/types';
import { dayBucket, formatDate } from '@/ui/format';

/** TVs someone has cast to. One that is only used with the remote is in "Your remotes"; a web browser is no TV to keep. */
export const castTvs = (rows: readonly DeviceRow[]): DeviceRow[] => rows.filter((d) => d.targets.some((x) => x.kind !== 'browser'));

/** "Google Cast" · "DLNA" · "Cast + DLNA". */
export function waysText(targets: readonly TargetDevice[]): string {
  const has = (k: TargetDevice['kind']) => targets.some((x) => x.kind === k);
  if (has('cast') && has('dlna')) return t('casting:s10.kind.castDlna');
  const one = (['cast', 'dlna', 'airplay'] as const).find(has);
  return one ? t(`casting:s10.kind.${one}`) : '';
}

/** "Google Cast · Last used today" · "… yesterday" · "… Dec 12, 2026". */
export function usedText(row: DeviceRow, now = Date.now()): string {
  const kinds = waysText(row.targets);
  const day = dayBucket(row.lastUsedAt, now);
  if (day) return t(day === 'today' ? 'settings:savedTvs.usedToday' : 'settings:savedTvs.usedYesterday', { kinds });
  return t('settings:savedTvs.usedOn', { kinds, date: formatDate(row.lastUsedAt) });
}

export interface SavedTv {
  id: string;
  name: string;
  line: string;
  /** Its remote goes with it: one more sentence in the question. */
  hasRemote: boolean;
}

export function useSavedTvs() {
  const rows = useLive(() => castTvs(listDevices(db)), [], ['devices']);
  const tvs = rows.map((d): SavedTv => ({ id: d.id, name: deviceName(d), line: usedText(d), hasRemote: !!d.remote }));
  const [forgetting, setForgetting] = useState<SavedTv | null>(null);
  return {
    tvs,
    /** Draw the question while `asking`. */
    forget: {
      ask: setForgetting,
      asking: forgetting ? { title: t('forgetTv.title', { tv: forgetting.name }), body: forgetText(forgetting.hasRemote) } : null,
      cancel: () => setForgetting(null),
      confirm: async (): Promise<void> => {
        if (!forgetting) return;
        setForgetting(null);
        await forgetTv(forgetting.id, remotesReady());
      },
    },
  };
}
export const forgetText = (hasRemote: boolean): string => [t('forgetTv.body'), hasRemote && t('forgetTv.remote')].filter(Boolean).join(' ');

/** "Rename this TV": starts with the name it has. Put it inside the dialog, so that it starts anew each time. */
export function useRenameTv({ id, name }: { id: string; name: string }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  return {
    value,
    error,
    change: (text: string) => {
      setValue(text);
      setError(null);
    },
    /** true = saved, close; false = the error is under the field. */
    save: (): boolean => {
      if (!value.trim()) {
        setError(t('renameTv.error'));
        return false;
      }
      renameDevice(db, id, value);
      return true;
    },
  };
}
