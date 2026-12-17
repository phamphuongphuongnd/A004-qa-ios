/** S-14 "Sleep timer". */
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { cast, useCast } from '@/state';
import { Button, OptionRow, RADIUS, Sheet, Txt, useCloseSheet, useColors } from '@/ui';

const MINUTES = [15, 30, 45, 60, 90] as const;
/** What was chosen last, for the tick; "Add 15 min" makes it something else. Counts only while the timer runs. */
let chosen: number | null = null;
function choose(m: number | null): void {
  chosen = m;
  cast().setSleep(m);
}

export function SleepSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const on = useCast((s) => !!s.sleep);
  return (
    <Sheet visible={visible} onClose={onClose} title={t('player:s12.sleepTimer')} footer={on ? <TurnOff /> : undefined}>
      <Running />
      <Choices />
    </Sheet>
  );
}

/** "28 min left" + "Add 15 min". */
function Running() {
  const c = useColors();
  const sleep = useCast((s) => s.sleep);
  if (!sleep) return null;
  return (
    <View testID="sleep-running" style={[styles.running, { backgroundColor: c.accentSoft }]}>
      <Txt kind="display" color="accent" style={styles.left}>
        {sleep.minutesLeft === null ? t('player:s14.endOfItem') : t('player:s14.left', { minutes: sleep.minutesLeft })}
      </Txt>
      <Button size="sm" kind="plain" label={t('player:s14.add')} onPress={addMore} />
    </View>
  );
}

function addMore(): void {
  chosen = null;
  cast().addSleep();
}

function Choices() {
  const close = useCloseSheet();
  const mode = useCast((s) => s.sleep?.mode ?? null);
  return (
    <View accessibilityRole="radiogroup">
      {MINUTES.map((m) => (
        <OptionRow key={m} label={t('player:s14.minutes', { minutes: m })} selected={mode === 'minutes' && chosen === m} onPress={() => close(() => choose(m))} />
      ))}
      <OptionRow label={t('player:s14.endOfItem')} selected={mode === 'endOfItem'} onPress={() => close(() => cast().setSleep('endOfItem'))} />
    </View>
  );
}

function TurnOff() {
  const close = useCloseSheet();
  return <Button full kind="danger" label={t('player:s14.turnOff')} onPress={() => close(() => choose(null))} />;
}

const styles = StyleSheet.create({
  running: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 18, paddingVertical: 10, borderRadius: RADIUS.card },
  left: { flexShrink: 1 },
});
