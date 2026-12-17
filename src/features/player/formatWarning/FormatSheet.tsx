/** S-18 "This video may not play" (product.md §5). Nothing is sent before an answer; swiped away = nothing is cast. */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { formatWarning } from '@/features/library/formatWords';
import { t } from '@/i18n';
import type { FormatCheck, MediaItem } from '@/media/types';
import { router } from '@/services/router';
import { cast } from '@/state';
import { Button, formatClock, formatSize, Icon, OptionRow, Sheet, SheetItem, Txt, useCloseSheet } from '@/ui';

import { useAnswer } from '../resume/useAnswer';

export interface FormatSheetProps {
  /** null = nothing to ask. */
  warning: { item: MediaItem; check: FormatCheck } | null;
  tv: string | null;
}
export function FormatSheet({ warning, tv }: FormatSheetProps) {
  const { last, visible, onClose, answer } = useAnswer(warning);
  /** The film the box was ticked for: unticked again for the next one. */
  const [ticked, setTicked] = useState<FormatSheetProps['warning']>(null);
  const dontAsk = !!last && ticked === last;
  const words = last && formatWarning(last.item, last.check, tv);
  return (
    <Sheet visible={visible} onClose={onClose} footer={<Buttons dontAsk={dontAsk} answer={answer} />}>
      {last ? (
        <>
          <View style={styles.item}>
            <SheetItem item={last.item} sub={about(last.item, last.check)} />
          </View>
          <View style={styles.title}>
            <Icon name="warn" size={24} color="warning" />
            <Txt kind="titleLg" style={styles.grow}>
              {words?.title}
            </Txt>
          </View>
          {words?.why ? (
            <Txt kind="bodyLg" style={styles.why}>
              {words.why}
            </Txt>
          ) : null}
          <OptionRow mark="box" label={t('player:s18.dontAsk')} selected={dontAsk} onPress={() => setTicked(dontAsk ? null : last)} />
        </>
      ) : null}
    </Sheet>
  );
}

/** "Video, 2:15 · 412 MB" */
const about = (item: MediaItem, check: FormatCheck) => {
  const length = item.durationMs ?? check.profile?.durationMs;
  const kind = length ? t(item.kind === 'video' ? 'library:item.typeVideo' : 'library:item.typeMusic', { duration: formatClock(length) }) : '';
  return [kind, item.sizeBytes ? formatSize(item.sizeBytes) : ''].filter(Boolean).join(' · ');
};

function Buttons({ dontAsk, answer }: { dontAsk: boolean; answer: ReturnType<typeof useAnswer>['answer'] }) {
  const close = useCloseSheet();
  return (
    <>
      <Button full label={t('player:s18.tryAnyway')} onPress={() => answer(close, () => cast().tryAnyway(dontAsk))} />
      <Button full kind="secondary" label={t('actions.skip')} onPress={() => answer(close, () => cast().skipPrompted())} />
      <Button full kind="text" label={t('actions.testMyTv')} onPress={() => close(() => router.push('/test-tv'))} />
    </>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  item: { paddingHorizontal: 24, paddingTop: 4 },
  title: { flexDirection: 'row', gap: 10, paddingHorizontal: 24, paddingTop: 20 },
  why: { paddingHorizontal: 24, paddingTop: 8, paddingBottom: 8 },
});
