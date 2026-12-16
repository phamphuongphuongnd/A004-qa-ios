/** The strip "Reconnect to Living Room TV" of S-02: there was a TV last time and there is none now. */
import { useState } from 'react';

import { db, deviceName, lastUsedTv, useLive } from '@/db';
import { cast, useCast } from '@/state';

let closed = false;

export function useReconnectStrip() {
  const [hidden, setHidden] = useState(closed);
  const away = useCast((s) => s.phase === 'disconnected');
  const last = useLive(() => lastUsedTv(db), [], ['devices']);
  return {
    tv: away && !hidden && last ? deviceName(last) : null,
    /** Not `cast().reconnect()`: that one knows only the TVs of this run of the app. */
    reconnect: () => (last ? cast().connect(last.targets.filter((x) => x.kind !== 'browser'), { confirmed: true }) : Promise.resolve('failed' as const)),
    /** ✕: until the app is started again. */
    close: () => {
      closed = true;
      setHidden(true);
    },
  };
}
