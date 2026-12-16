// First, as a bare side-effect import: initialises i18n before any screen module. A named import alone is NOT enough —
// Metro `inlineRequires` defers it until the first t() call, so a fresh install rendered raw keys (A010 B-01).
import '@/i18n';

import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ensureMigrated } from '@/db';
import { RouterBridge } from '@/services/router';
import { AppAppearance } from '@/startup/AppAppearance';
import { PlainMessage } from '@/startup/PlainMessage';
import { afterFirstFrame, startApp } from '@/startup/wiring';
import { clearCrash, installCrashHandler, useCrashed } from '@/ui/crash';
import { useCastNotices } from '@/ui/player';
import { useToastTimer } from '@/ui/toasts';

void SplashScreen.preventAutoHideAsync();
installCrashHandler();

/** Deep links keep the tabs underneath for Back. */
export const unstable_settings = { anchor: '(tabs)' };

/** An error while drawing: expo-router shows this instead of the app. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  const { t } = useTranslation();
  useEffect(() => void SplashScreen.hideAsync(), []);
  return <PlainMessage title={t('crash.title')} body={t('crash.body')} onRetry={() => void retry()} />;
}

/** Root stack: tabs at the bottom, every other screen pushed above them. Screens read SQLite synchronously, so the
 * migrations finish before the first one renders. The look (theme, fonts, toast) comes with the new mockup. */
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

  if (dbState === 'opening') return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {dbState === 'failed' ? (
          // The disk is full, the file is damaged: nothing else can work.
          <PlainMessage
            title={t('dbError.title')}
            body={t('dbError.body')}
            onRetry={() => {
              setDbState('opening');
              setAttempt((n) => n + 1);
            }}
          />
        ) : crashed ? (
          <PlainMessage title={t('crash.title')} body={t('crash.body')} onRetry={clearCrash} />
        ) : (
          <AppAppearance>
            <RouterBridge />
            <Stack screenOptions={{ headerShown: false }} />
            <Messages />
          </AppAppearance>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** What the app says by itself. The design draws `useToast()` here, after the screens, and the S-10 sheet beside it. */
function Messages() {
  useToastTimer();
  useCastNotices();
  return null;
}
