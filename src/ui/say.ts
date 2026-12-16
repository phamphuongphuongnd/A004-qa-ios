/** Words made from data, the same on every screen. */
import { t } from '@/i18n';
import type { MediaItem, MediaKind } from '@/media/types';
import type { Fit } from '@/queue/queue';

import { formatClock } from './format';

export interface MediaFlags {
  favorite?: boolean;
  /** "May not play" or "Unlikely" on the TV in use. */
  warn?: boolean;
  playing?: boolean;
}

/** What the screen reader says about a picture, video or song: name, kind, length, artist, then what the little signs show. */
export function spokenItem(item: MediaItem, f: MediaFlags = {}): string {
  return [
    item.name,
    t(`kind.${item.kind === 'audio' ? 'music' : item.kind}`),
    item.durationMs ? formatClock(item.durationMs) : '',
    item.kind === 'audio' ? item.artist : '',
    f.playing && t('a11y.playingNow'),
    f.favorite && t('menu.favorite'),
    f.warn && t('a11y.mayNotPlay'),
  ]
    .filter(Boolean)
    .join(', ');
}

const COUNTS = { photo: 'counts.photo', video: 'counts.video', audio: 'counts.song' } as const;

/** "148 photos" · "120 photos · 28 videos" (S-03). */
export function countsLine(counts: Partial<Record<MediaKind, number>>): string {
  return (['photo', 'video', 'audio'] as const).flatMap((k) => (counts[k] ? [t(COUNTS[k], { count: counts[k] })] : [])).join(' · ');
}

/** The toast after "Play next", "Add to queue", "Add to playlist". */
export function addedText(fit: Fit, where: 'queue' | 'playlist'): string {
  switch (fit) {
    case 'all':
      return t(where === 'queue' ? 'toast.addedToQueue' : 'toast.addedToPlaylist');
    case 'part':
      return t('toast.limit');
    case 'full':
      return t(where === 'queue' ? 'toast.queueFull' : 'toast.playlistFull');
    case 'locked':
      return t('toast.allProtected');
  }
}
