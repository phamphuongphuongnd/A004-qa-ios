import { requireOptionalNativeModule } from 'expo';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { IS_ANDROID } from './platform';

/**
 * Android: status bar icons and navigation buttons follow the app's theme, also on the windows of sheets and dialogs.
 * Through modules/system-bars, because expo-navigation-bar only flips a flag that Android 11–14 ignores (A006 B-12, A001
 * `src/theme/systemBars.ts`). Does nothing on iPhone and in Jest. The module kept the name it was born with in A001.
 */
const native = requireOptionalNativeModule<{ setBarsLight(light: boolean): Promise<void> }>('MetalfindSystemBars');

/** Who wants what, the newest last: when a dark screen goes away, the one under it gets its icons back. */
const wanted: { dark: boolean }[] = [];
function apply() {
  const now = wanted.at(-1);
  if (now && IS_ANDROID) void native?.setBarsLight(!now.dark).catch((e: unknown) => console.warn('[system-bars]', e));
}

export function useSystemBarsStyle(dark: boolean) {
  const [mine] = useState(() => ({ dark }));
  useEffect(() => {
    wanted.push(mine);
    // A recreated activity, or coming back from another app, can reset it.
    const sub = AppState.addEventListener('change', (s) => s === 'active' && apply());
    return () => {
      sub.remove();
      wanted.splice(wanted.indexOf(mine), 1);
      apply();
    };
  }, [mine]);
  useEffect(() => {
    const entry = wanted.find((w) => w === mine);
    if (entry) entry.dark = dark;
    apply();
    const again = setTimeout(apply, 300);
    return () => clearTimeout(again);
  }, [mine, dark]);
}
