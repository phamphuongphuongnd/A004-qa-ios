import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';

/** product.md §4: four tabs. The look (icons, mini-player above the bar) comes with the theme in Step 3. */
export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: t('tabs.library') }} />
      <Tabs.Screen name="saved" options={{ title: t('tabs.saved') }} />
      <Tabs.Screen name="remote" options={{ title: t('tabs.remote') }} />
      <Tabs.Screen name="settings" options={{ title: t('tabs.settings') }} />
    </Tabs>
  );
}
