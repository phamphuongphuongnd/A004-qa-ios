/** S-27 Troubleshooting: seven headings, one open at a time (product.md §5). */
import { useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Button, Icon, Screen, SHADOW, TopBar, Txt, useColors } from '@/ui';

import { testMyTv } from './page';
import { useTroubles, type Trouble } from './troubleshooting';

export function TroubleshootingScreen() {
  const { open: wanted } = useLocalSearchParams<{ open?: string }>();
  const { list, open, toggle } = useTroubles(wanted);
  return (
    <Screen scroll narrow header={<TopBar title={t('settings:s27.title')} />} contentStyle={styles.list}>
      {list.map((x) => (
        <Card key={x.id} id={x.id} title={x.title} steps={x.steps} open={open === x.id} onToggle={toggle} />
      ))}
    </Screen>
  );
}

function Card({ id, title, steps, open, onToggle }: { id: Trouble; title: string; steps: readonly string[]; open: boolean; onToggle: (id: Trouble) => void }) {
  const c = useColors();
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.line, boxShadow: SHADOW.card }]}>
      <Pressable testID={`trouble-${id}`} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} onPress={() => onToggle(id)} style={({ pressed }) => [styles.head, { opacity: pressed ? 0.6 : 1 }]}>
        <Txt weight={600} style={styles.grow}>
          {title}
        </Txt>
        <Icon name={open ? 'up' : 'down'} size={20} color="ink2" />
      </Pressable>
      {open ? (
        <View style={styles.steps}>
          {steps.map((step, i) => (
            <View key={step} style={styles.step}>
              <View style={[styles.number, { backgroundColor: c.accentSoft }]}>
                <Txt kind="micro" weight={700} color="accent">
                  {String(i + 1)}
                </Txt>
              </View>
              <Txt weight={400} style={styles.grow}>
                {step}
              </Txt>
            </View>
          ))}
          <View style={styles.test}>
            <Button kind="secondary" size="sm" icon="ok" label={t('actions.testMyTv')} onPress={() => testMyTv()} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  list: { paddingHorizontal: 16, paddingTop: 6, gap: 8 },
  card: { borderRadius: 18, borderWidth: 1, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 },
  steps: { paddingHorizontal: 16, paddingBottom: 12, gap: 8 },
  step: { flexDirection: 'row', gap: 10 },
  number: { minWidth: 22, minHeight: 22, borderRadius: 11, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  test: { flexDirection: 'row' },
});
