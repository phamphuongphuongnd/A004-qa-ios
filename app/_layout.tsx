// First, as a bare side-effect import: initialises i18n before any screen module. A named import alone is NOT enough —
// Metro `inlineRequires` defers it until the first t() call, so a fresh install rendered raw keys (A010 B-01).
import '@/i18n';

import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ensureMigrated } from '@/db';
import { RouterBridge } from '@/services/router';
import { AppAppearance } from '@/startup/AppAppearance';
import { CastPrompts } from '@/features/player/resume/CastPrompts';
import { TvPicker } from '@/features/tv/TvPicker';
import { Trouble } from '@/startup/Trouble';
import { useFirstRun } from '@/startup/firstRun';
import { startShares } from '@/startup/shares';
import { afterFirstFrame, startApp } from '@/startup/wiring';
import { clearCrash, installCrashHandler, useCrashed } from '@/ui/crash';
import { useCastNotices } from '@/ui/player';
import { sheetRouteOptions } from '@/ui/sheetOptions';
import { VolumeOverlay } from '@/ui/Slider';
import { useColors } from '@/ui/theme';
import { ToastHost } from '@/ui/Toast';
import { useToastTimer } from '@/ui/toasts';

void SplashScreen.preventAutoHideAsync();
installCrashHandler();

/** Deep links keep the tabs underneath for Back. */
export const unstable_settings = { anchor: '(tabs)' };

/** An error while drawing: expo-router shows this instead of the app. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  const { t } = useTranslation();
  useEffect(() => void SplashScreen.hideAsync(), []);
  return <Trouble title={t('crash.title')} body={t('crash.body')} onRetry={() => void retry()} />;
}

/** Root stack: tabs at the bottom, every other screen pushed above them. Screens read SQLite synchronously, so the
 * migrations finish before the first one renders. */
export default function RootLayout() {
  const { t } = useTranslation();
  const [dbState, setDbState] = useState<'opening' | 'ready' | 'failed'>('opening');
  const [attempt, setAttempt] = useState(0);
  const crashed = useCrashed();

  useEffect(() => {
    ensureMigrated().then(
      () => {
        startApp();
        setDbState('ready');
      },
      () => setDbState('failed'),
    );
  }, [attempt]);

  useEffect(() => {
    if (dbState === 'opening') return;
    void SplashScreen.hideAsync();
    if (dbState === 'ready') afterFirstFrame();
  }, [dbState]);

  // S-05: a file another app shares opens the sheet from wherever the app is.
  useEffect(() => (dbState === 'ready' ? startShares() : undefined), [dbState]);

  if (dbState === 'opening') return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {dbState === 'failed' ? (
          // The disk is full, the file is damaged: nothing else can work.
          <Trouble
            title={t('dbError.title')}
            body={t('dbError.body')}
            onRetry={() => {
              setDbState('opening');
              setAttempt((n) => n + 1);
            }}
          />
        ) : crashed ? (
          <Trouble title={t('crash.title')} body={t('crash.body')} onRetry={clearCrash} />
        ) : (
          <AppAppearance>
            <RouterBridge />
            <Screens />
            <Messages />
          </AppAppearance>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** The window behind the screens has the theme's colour: no white flash when one slides in. */
function Screens() {
  const c = useColors();
  const { fontScale } = useWindowDimensions();
  useFirstRun();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="share" options={sheetRouteOptions(fontScale)} />
      <Stack.Screen name="slideshow" options={sheetRouteOptions(fontScale, true)} />
    </Stack>
  );
}

/** Over every screen: the S-10 sheet (it opens by `openTvPicker()`), the questions S-18 and S-29, the floating volume bar and the toast. */
function Messages() {
  useToastTimer();
  useCastNotices();
  return (
    <>
      <TvPicker />
      <CastPrompts />
      <VolumeOverlay />
      <ToastHost />
    </>
  );
}
