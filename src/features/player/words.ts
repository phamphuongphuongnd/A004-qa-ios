/** What went wrong, in the words of product.md §5.1, and which buttons belong to it. Pure: the cards only draw it. */
import { t } from '@/i18n';
import { codecName } from '@/media/names';
import type { FormatCheck, MediaItem } from '@/media/types';
import type { Problem } from '@/state';

/** The codec to blame in "It may not support HEVC video.": only when the table doubts it. */
function blamed(check: FormatCheck | undefined): string | null {
  return check?.reasons.includes('videoCodec') ? (codecName(check.profile?.videoCodec) ?? null) : null;
}

/** "Home NAS" of "Home NAS › Movies › 2025". */
export const serverOf = (item: Pick<MediaItem, 'folder'> | null) => item?.folder?.split(' › ')[0]?.trim() || null;

export type ProblemButton = 'skip' | 'tryAgain' | 'testMyTv' | 'remove' | 'chooseTv' | 'chooseAnotherTv' | 'reconnect';
export interface ProblemWords {
  title: string;
  body: string;
  /** The first one is the main button. */
  buttons: ProblemButton[];
}

/** `next`: there is something to skip to. null = not a problem S-12 shows by itself. */
export function problemWords(p: Problem, next: boolean): ProblemWords | null {
  const tv = p.tvName ?? 'TV';
  const only = (list: ProblemButton[]) => list.filter((b) => b !== 'skip' || next);
  if (p.tooMany) return { title: t('player:problem.cantPlay.title', { tv }), body: t('player:problem.tooMany'), buttons: ['testMyTv', 'tryAgain'] };
  switch (p.code) {
    case 'E-03':
      return { title: t('player:problem.wifiChanged.title'), body: t('player:problem.wifiChanged.body'), buttons: ['chooseTv'] };
    case 'E-04':
      return { title: t('player:problem.lost.title', { tv }), body: t('player:problem.lost.body'), buttons: ['reconnect', 'chooseAnotherTv'] };
    case 'E-06':
      return { title: t('player:problem.cantPlay.title', { tv }), body: whyNot(p), buttons: only(p.reason === 'kindNotSupported' ? ['skip', 'chooseAnotherTv'] : ['skip', 'tryAgain', 'testMyTv']) };
    case 'E-07': {
      const server = serverOf(p.item);
      return { title: server ? t('library:s08.offlineTitle', { name: server }) : t('common:item.serverOffline'), body: t('library:s08.offlineBody'), buttons: only(['tryAgain', 'skip']) };
    }
    case 'E-08':
      return { title: t('player:problem.missing.title'), body: t('player:problem.missing.body'), buttons: only(['skip', 'remove']) };
    case 'E-09':
      return { title: t('player:problem.blank.title'), body: t('player:problem.blank.body', { tv }), buttons: only(['tryAgain', 'skip', 'testMyTv']) };
    default:
      return null;
  }
}

function whyNot(p: Problem): string {
  if (p.reason === 'kindNotSupported') return t('player:iphone.airplayPhotos');
  if (p.reason === 'unreadable') return t('player:problem.cantPlay.unreadable');
  if (p.reason === 'fetchFailed') return t('player:problem.cantPlay.notFetched');
  const codec = blamed(p.check);
  return codec ? t('player:problem.cantPlay.codec', { codec }) : t('player:problem.cantPlay.unknown');
}
