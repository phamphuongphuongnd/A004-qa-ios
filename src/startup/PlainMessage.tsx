import { Button, ScrollView, StyleSheet, Text } from 'react-native';

import { t } from '@/i18n';
import { useDark } from '@/ui/appearance';

/** A whole screen with one message and "Try again", when nothing else can be drawn. Black on white until the design comes. */
export function PlainMessage({ title, body, onRetry }: { title: string; body: string; onRetry: () => void }) {
  const dark = useDark();
  const ink = { color: dark ? 'white' : 'black' };
  return (
    <ScrollView style={{ backgroundColor: dark ? 'black' : 'white' }} contentContainerStyle={styles.page}>
      <Text accessibilityRole="header" style={[styles.title, ink]}>
        {title}
      </Text>
      <Text style={[styles.body, ink]}>{body}</Text>
      <Button title={t('actions.tryAgain')} onPress={onRetry} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  title: { fontSize: 20, textAlign: 'center' },
  body: { fontSize: 16, textAlign: 'center' },
});
