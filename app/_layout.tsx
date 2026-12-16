// First, as a bare side-effect import: initialises i18n before any screen module. A named import alone is NOT enough —
// Metro `inlineRequires` defers it until the first t() call, so a fresh install rendered raw keys (A010 B-01).
import '@/i18n';

import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ensureMigrated } from '@/db';
import { RouterBridge } from '@/services/router';

void SplashScreen.preventAutoHideAsync();

/** Deep links keep the tabs underneath for Back. */
export const unstable_settings = { anchor: '(tabs)' };

/** Root stack: tabs at the bottom, every other screen pushed above them. Screens read SQLite synchronously, so the
 * migrations finish before the first one renders. Theme, crash screen and the onboarding gate come in Step 3. */
export default function RootLayout() {
  const [dbState, setDbState] = useState<'opening' | 'ready' | 'failed'>('opening');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    ensureMigrated().then(
      () => setDbState('ready'),
      () => setDbState('failed'),
    );
  }, [attempt]);

  useEffect(() => {
    if (dbState !== 'opening') void SplashScreen.hideAsync();
  }, [dbState]);

  if (dbState === 'opening') return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {dbState === 'failed' ? (
          <DatabaseError
            onRetry={() => {
              setDbState('opening');
              setAttempt((n) => n + 1);
            }}
          />
        ) : (
          <>
            <RouterBridge />
            <Stack screenOptions={{ headerShown: false }} />
          </>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** The database could not be opened / migrated (disk full, corrupt file, wrong bundle): nothing else can work. */
function DatabaseError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 }}>
      <Text accessibilityRole="header" style={{ fontSize: 20 }}>
        {t('dbError.title')}
      </Text>
      <Text style={{ fontSize: 16, textAlign: 'center' }}>{t('dbError.body')}</Text>
      <Button title={t('actions.tryAgain')} onPress={onRetry} />
    </View>
  );
}
