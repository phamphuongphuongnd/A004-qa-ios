/** "This video may not play" and why (product.md S-18): the sheet before casting, and the note in Details. */
import { t } from '@/i18n';
import { mayBeSilent } from '@/media/formatCheck';
import { codecName } from '@/media/names';
import type { FormatCheck, MediaItem } from '@/media/types';

/** `why` is undefined when it names a TV and there is none. null = nothing to warn about. */
export function formatWarning(item: Pick<MediaItem, 'kind'>, check: FormatCheck, tv: string | null): { title: string; why: string | undefined } | null {
  if (check.verdict === 'good') return null;
  const { profile } = check;
  const kind = item.kind === 'audio' ? 'music' : 'video';
  const title = t(`player:s18.${kind}.${check.verdict === 'unlikely' ? 'unlikely' : 'mayNot'}`);
  const onTv = (text: (name: string) => string) => (tv ? text(tv) : undefined);
  const why = (): string | undefined => {
    const container = codecName(profile?.container);
    if (check.reasons.includes('unreadable')) return t('player:s18.unreadable');
    if (check.reasons.includes('container') && check.verdict === 'unlikely' && container) return t('player:s18.containerUnlikely', { type: container });
    if (check.reasons.includes('failedBefore')) return onTv((name) => t('player:s18.failedBefore', { tv: name }));
    const codec = codecName(profile?.videoCodec);
    if (check.reasons.includes('videoCodec') && codec) return onTv((name) => t('player:s18.codec', { tv: name, codec }));
    if (check.reasons.includes('container') && container) return onTv((name) => t('player:s18.container', { tv: name, type: container }));
    const sound = codecName(profile?.audio[0]?.codec);
    if (check.reasons.includes('audioCodec') && sound) return mayBeSilent(profile) ? t('player:s18.sound', { codec: sound }) : onTv((name) => t('player:s18.audioCodec', { tv: name, codec: sound }));
    return undefined;
  };
  return { title, why: why() };
}
