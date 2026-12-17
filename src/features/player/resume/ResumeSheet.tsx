/** S-29 "Pick up where you left off?" (product.md §5). Swiped away = nothing is cast. */
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { cast } from '@/state';
import { Button, formatClock, Sheet, SheetItem, Txt, useCloseSheet } from '@/ui';

import { useAnswer } from './useAnswer';

export interface ResumeSheetProps {
  /** null = nothing to ask. */
  place: { item: MediaItem; positionMs: number; durationMs: number } | null;
}
export function ResumeSheet({ place }: ResumeSheetProps) {
  const { last, visible, onClose, answer } = useAnswer(place);
  const time = formatClock(last?.positionMs ?? 0);
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      footer={<Buttons time={time} answer={answer} />}
    >
      {last ? (
        <View style={styles.page}>
          <SheetItem wide item={last.item} sub={t('player:s29.of', { time, total: formatClock(last.durationMs) })} progress={last.durationMs ? last.positionMs / last.durationMs : undefined} />
          <Txt kind="titleLg">{t('player:s29.title')}</Txt>
        </View>
      ) : null}
    </Sheet>
  );
}

function Buttons({ time, answer }: { time: string; answer: ReturnType<typeof useAnswer>['answer'] }) {
  const close = useCloseSheet();
  return (
    <>
      <Button full icon="play" label={t('player:s29.resume', { time })} onPress={() => answer(close, () => cast().answerResume(true))} />
      <Button full kind="secondary" label={t('player:s29.startOver')} onPress={() => answer(close, () => cast().answerResume(false))} />
    </>
  );
}

const styles = StyleSheet.create({ page: { gap: 20, paddingHorizontal: 24, paddingTop: 4, paddingBottom: 8 } });
