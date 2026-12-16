/** Light or dark, without any colour: the phone decides unless S-26 "Theme" says otherwise. The design's theme asks `useDark()`. */
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { createContext, use, useEffect, type ReactNode } from 'react';
import { Appearance, useColorScheme } from 'react-native';

import { useSystemBarsStyle } from './systemBars';

export type ThemePreference = 'system' | 'light' | 'dark';
const DarkContext = createContext<boolean | null>(null);

/** One at the root (src/startup/AppAppearance.tsx). Another one inside forces a part of a screen. */
export function AppearanceProvider({ preference = 'system', children }: { preference?: ThemePreference; children: ReactNode }) {
  const system = useColorScheme();
  return <DarkContext value={preference === 'dark' || (preference === 'system' && system === 'dark')}>{children}</DarkContext>;
}

/** Outside a provider (a crash before it) the phone's own choice. */
export function useDark(): boolean {
  return use(DarkContext) ?? Appearance.getColorScheme() === 'dark';
}

/** Once, inside the provider: status bar and navigation buttons. `background` = the window behind screen changes and the keyboard. */
export function SystemBars({ background }: { background?: string }) {
  const dark = useDark();
  useSystemBarsStyle(dark);
  useEffect(() => {
    if (background) SystemUI.setBackgroundColorAsync(background).catch(() => undefined);
  }, [background]);
  return <StatusBar style={dark ? 'light' : 'dark'} />;
}
