/** S-25 "Screen mirroring" (product.md §5): a shortcut to the phone's own screen; TVBeam does not mirror itself. */
import * as IntentLauncher from 'expo-intent-launcher';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Button, Footer, Icon, IconWell, Note, RADIUS, Screen, showToast, TopBar, Txt, useColors } from '@/ui';
import { IS_IOS } from '@/ui/platform';

import { PhoneDrawing, TvDrawing } from './drawings';

/** Cast settings, then Samsung's Smart View name for the same screen; none of them = "Look for Cast or Smart View". */
export async function openMirroringSettings(): Promise<boolean> {
  for (const action of [IntentLauncher.ActivityAction.CAST_SETTINGS, 'com.samsung.android.smartview.SETTINGS']) {
    try {
      await IntentLauncher.startActivityAsync(action);
      return true;
    } catch {
      // the next one
    }
  }
  return false;
}

export function MirroringScreen() {
  const open = async () => {
    if (!(await openMirroringSettings())) showToast(t('settings:s25.missing'));
  };
  return <MirroringView ios={IS_IOS} onOpen={() => void open()} />;
}

export function MirroringView({ ios, onOpen }: { ios: boolean; onOpen: () => void }) {
  const c = useColors();
  return (
    <Screen header={<TopBar title={t('settings:s25.title')} />} scroll narrow footer={ios ? undefined : <Footer><Button full label={t('settings:s25.open')} onPress={onOpen} /></Footer>}>
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.picture, { backgroundColor: c.surface2 }]}>
        <PhoneDrawing />
        <Icon name="right" size={24} color="accent" />
        <View style={styles.shrink}>
          <TvDrawing width={150} />
        </View>
      </View>
      <View style={styles.texts}>
        <Txt kind="display">{t('settings:s25.heading')}</Txt>
        <Txt kind="bodyLg" color="ink2">
          {ios ? t('settings:s25.iosBody') : t('settings:s25.body')}
        </Txt>
        {ios ? (
          (['open', 'tap', 'choose'] as const).map((k, i) => (
            <View key={k} style={styles.step}>
              <IconWell icon={k === 'open' ? 'down' : k === 'tap' ? 'mirror' : 'tv'} size={32} tone="accent" />
              <Txt style={styles.grow}>{`${i + 1}. ${t(`settings:s25.iosSteps.${k}`)}`}</Txt>
            </View>
          ))
        ) : (
          <Note icon="info" tone="success" text={t('settings:s25.note')} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  picture: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingVertical: 48, marginHorizontal: 16, marginTop: 8, borderRadius: RADIUS.card },
  texts: { gap: 12, padding: 20 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  shrink: { flexShrink: 1 },
  grow: { flex: 1, minWidth: 0 },
});
