import { requireOptionalNativeModule } from 'expo';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * Android: status bar icons and navigation buttons follow the app's theme, also on the windows of sheets and dialogs.
 * Through modules/system-bars, because expo-navigation-bar only flips a flag that Android 11–14 ignores (A006 B-12, A001
 * `src/theme/systemBars.ts`). Does nothing on iPhone and in Jest. The module kept the name it was born with in A001.
 */
const native = requireOptionalNativeModule<{ setBarsLight(light: boolean): Promise<void> }>('MetalfindSystemBars');

export function useSystemBarsStyle(dark: boolean) {
  useEffect(() => {
    if (Platform.OS !== 'android' || !native) return;
    const apply = () => void native.setBarsLight(!dark).catch((e: unknown) => console.warn('[system-bars]', e));
    apply();
    // A recreated activity, or coming back from another app, can reset it.
    const again = setTimeout(apply, 300);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && apply());
    return () => {
      clearTimeout(again);
      sub.remove();
    };
  }, [dark]);
}
