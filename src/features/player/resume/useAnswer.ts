import { useRef, useState } from 'react';

import { cast } from '@/state';

/**
 * A question of the cast controller as a sheet: it keeps its words while it slides away, and the answer is given only once
 * it is gone, as another question may follow (S-18, then S-29) and iPhone refuses a window while one is leaving.
 * Swiped away = no answer: nothing is cast.
 */
export function useAnswer<T>(question: T | null) {
  const [last, setLast] = useState(question);
  const [answered, setAnswered] = useState(false);
  const answering = useRef(false);
  if (question && question !== last) {
    setLast(question);
    setAnswered(false);
  }
  return {
    last,
    visible: !!question && !answered,
    onClose: () => (answering.current ? setAnswered(true) : cast().dismissPrompt()),
    /** `close` = useCloseSheet(), called inside the sheet. */
    answer: (close: (then: () => void) => void, give: () => void) => {
      if (answering.current) return;
      answering.current = true;
      close(() => {
        answering.current = false;
        give();
      });
    },
  };
}
