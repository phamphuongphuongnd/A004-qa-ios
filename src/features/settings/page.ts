/** S-26 Settings without a look: the values, the choices of its sheets, what each row does. */
import { nativeApplicationVersion } from 'expo-application';
import { useState } from 'react';

import { clearRecents, db, getSettings, listDevices, listRecents, setSettings, useLive, type AppSettings } from '@/db';
import { t } from '@/i18n';
import { MANUAL, PHOTO_CHOICES } from '@/queue/photoTimer';
import { router } from '@/services/router';
import { showToast } from '@/ui/toasts';

import { castTvs } from './savedTvs';

export interface Choice<T> {
  value: T;
  label: string;
  note?: string;
}

const QUALITIES: readonly AppSettings['photoQuality'][] = ['standard', 'high'];
const SECONDS: readonly AppSettings['photoSeconds'][] = PHOTO_CHOICES;
const THEMES: readonly AppSettings['theme'][] = ['system', 'light', 'dark'];

/** "Photo quality", "Default time per photo", "Theme": the rows of their sheets, in order. */
export const qualityChoices = (): Choice<AppSettings['photoQuality']>[] =>
  QUALITIES.map((value) => ({ value, label: t(`settings:s26.quality.${value}`), note: t(`settings:s26.quality.${value}Note`) }));
export const timeChoices = (): Choice<AppSettings['photoSeconds']>[] => SECONDS.map((value) => ({ value, label: value === MANUAL ? t('settings:s26.manual') : t('settings:s26.seconds', { seconds: value }) }));
export const themeChoices = (): Choice<AppSettings['theme']>[] => THEMES.map((value) => ({ value, label: t(`settings:s26.themes.${value}`) }));

const labelOf = <T>(choices: Choice<T>[], value: T): string => choices.find((c) => c.value === value)?.label ?? '';

/** "Version 1.0.0", also in S-28. */
export const versionText = (): string => t('settings:s26.version', { version: nativeApplicationVersion ?? '1.0.0' });

type Choosable = 'photoQuality' | 'photoSeconds' | 'theme';
type Switch = 'warnAboutFormats' | 'volumeKeysControlTv' | 'vibrateOnTap';

export function useSettingsPage() {
  const values = useLive(() => getSettings(db), [], ['settings']);
  const tvs = useLive(() => castTvs(listDevices(db)).length, [], ['devices']);
  const [clearing, setClearing] = useState(false);
  return {
    values,
    /** At the right end of the rows. */
    shown: {
      photoQuality: labelOf(qualityChoices(), values.photoQuality),
      photoSeconds: labelOf(timeChoices(), values.photoSeconds),
      theme: labelOf(themeChoices(), values.theme),
      savedTvs: t('counts.tv', { count: tvs }),
    },
    choose: <K extends Choosable>(key: K, value: AppSettings[K]) => setSettings(db, { [key]: value }),
    toggle: (key: Switch) => setSettings(db, { [key]: !values[key] }),
    version: versionText(),
    /** "Clear recent?": draw the question while `asking`. */
    clearRecent: {
      /** Nothing to clear: says so, no question. */
      ask: () => (listRecents(db).length ? setClearing(true) : showToast(t('nothingHere'))),
      asking: clearing,
      cancel: () => setClearing(false),
      confirm: () => {
        clearRecents(db);
        setClearing(false);
        showToast(t('toast.removed'));
      },
    },
    open: {
      savedTvs: () => router.push('/settings/tvs'),
      testMyTv,
      troubleshooting: () => router.push('/troubleshooting'),
      mirroring: () => router.push('/mirroring'),
      privacy: () => router.push('/privacy'),
    },
  };
}

/** S-22 asks for a TV by itself when none is connected; `tv` = this one of "Saved TVs". */
export function testMyTv(tv?: string): void {
  if (tv) router.push({ pathname: '/test-tv', params: { tv } });
  else router.push('/test-tv');
}
