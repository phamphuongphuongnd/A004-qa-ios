import { useTranslation } from 'react-i18next';
import { Button, Text, View } from 'react-native';

import { router } from '@/services/router';

export default function NotFound() {
  const { t } = useTranslation();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
      <Text accessibilityRole="header" style={{ fontSize: 20 }}>
        {t('notFound.title')}
      </Text>
      <Button title={t('notFound.action')} onPress={() => router.dismissTo('/')} />
    </View>
  );
}
