import { usePreventRemove } from 'expo-router';
import { useState } from 'react';

import { t } from '@/i18n';

/** "Discard changes?": draw a dialog while `asking`. */
export interface DiscardQuestion {
  asking: boolean;
  /** "Keep editing", also Back and a tap outside. */
  keep: () => void;
  discard: () => void;
}
export const discardTexts = () => ({ title: t('discard.title'), body: t('discard.body'), cancelLabel: t('discard.keep'), confirmLabel: t('discard.confirm') });

/**
 * A form that is a whole screen (S-09): while `dirty`, Back and the swipe ask first. Set `saved` before leaving on purpose.
 * (A008 B-47: "Discard" must switch the guard off before it leaves, or it asks for ever.)
 */
export function useDiscardGuard(dirty: boolean, saved = false): DiscardQuestion {
  const [blocked, setBlocked] = useState<null | (() => void)>(null);
  const [leaving, setLeaving] = useState(false);
  usePreventRemove(dirty && !saved && !leaving, ({ repeat }) => setBlocked(() => repeat));
  return {
    asking: !!blocked,
    keep: () => setBlocked(null),
    discard: () => {
      setBlocked(null);
      setLeaving(true);
      blocked?.();
    },
  };
}
