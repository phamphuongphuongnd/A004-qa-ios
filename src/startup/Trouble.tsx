import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Button } from '@/ui/Button';
import { Empty } from '@/ui/Feedback';
import { useColors } from '@/ui/theme';

/** A whole screen with one message and "Try again", when nothing else can be drawn. Works outside every provider. */
export function Trouble({ title, body, onRetry }: { title: string; body: string; onRetry: () => void }) {
  return (
    <View style={[styles.fill, { backgroundColor: useColors().bg }]}>
      <Empty icon="warn" tone="error" title={title} body={body}>
        <Button full label={t('actions.tryAgain')} onPress={onRetry} />
      </Empty>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
