/** The chips of "Time per photo" (S-15) and "Speed" (S-16): the seconds in one row, "Manual" after them. */
import { t } from '@/i18n';
import { MANUAL, PHOTO_SECONDS, type PhotoSeconds } from '@/queue/photoTimer';
import type { Option } from '@/ui/Chips';

export const secondsChips = (): Option<PhotoSeconds>[] => PHOTO_SECONDS.map((value) => ({ value, label: t('player:s15.seconds', { seconds: value }) }));
export const manualChip = (): Option<PhotoSeconds> => ({ value: MANUAL, label: t('player:s15.manual') });
