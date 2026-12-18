/** S-26 Settings, tab 4 (product.md §5). What the rows do: page.ts. */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { ChoiceSheet, Dialog, Group, IconWell, Overline, Screen, SettingRow, SwitchRow, TabHeader, Txt, type IconName } from '@/ui';

import { qualityChoices, themeChoices, timeChoices, useSettingsPage } from './page';

type OpenSheet = null | 'quality' | 'seconds' | 'theme';

export function SettingsScreen() {
  const p = useSettingsPage();
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const close = () => setSheet(null);
  return (
    <>
      <Screen tab scroll narrow header={<TabHeader title={t('tabs.settings')} tv={false} />}>
        <Overline title={t('settings:s26.casting')} />
        <Group inset={58}>
          <SettingRow icon="image" title={t('settings:s26.photoQuality')} value={p.shown.photoQuality} onPress={() => setSheet('quality')} testID="photo-quality" />
          <SettingRow icon="timer" title={t('settings:s26.defaultTime')} value={p.shown.photoSeconds} onPress={() => setSheet('seconds')} testID="photo-seconds" />
          <SwitchRow icon="warn" title={t('settings:s26.warnFormats')} value={p.values.warnAboutFormats} onChange={() => p.toggle('warnAboutFormats')} />
          <SwitchRow icon="volume" title={t('settings:s26.volumeButtons')} value={p.values.volumeKeysControlTv} onChange={() => p.toggle('volumeKeysControlTv')} />
        </Group>
        <Overline title={t('settings:s26.remote')} />
        <Group inset={58}>
          <SwitchRow icon="tap" title={t('settings:s26.vibrate')} value={p.values.vibrateOnTap} onChange={() => p.toggle('vibrateOnTap')} />
        </Group>
        <Overline title={t('settings:s26.tvs')} />
        <Group inset={58}>
          <SettingRow icon="tv" title={t('settings:s26.savedTvs')} value={p.shown.savedTvs} onPress={p.open.savedTvs} testID="saved-tvs" />
          <SettingRow icon="ok" title={t('actions.testMyTv')} onPress={() => p.open.testMyTv()} testID="test-tv" />
        </Group>
        <Overline title={t('settings:s26.look')} />
        <Group inset={58}>
          <SettingRow icon="sun" title={t('settings:s26.theme')} value={p.shown.theme} onPress={() => setSheet('theme')} testID="theme" />
        </Group>
        <Overline title={t('settings:s26.help')} />
        <Group inset={58}>
          <SettingRow icon="help" title={t('settings:s27.title')} onPress={p.open.troubleshooting} testID="troubleshooting" />
          <SettingRow icon="mirror" title={t('settings:s25.title')} onPress={p.open.mirroring} testID="mirroring" />
        </Group>
        <Overline title={t('settings:s26.about')} />
        <Group inset={58}>
          <SettingRow icon="shield" title={t('settings:s28.title')} onPress={p.open.privacy} testID="privacy" />
          <FlatRow icon="history" title={t('settings:s26.clearRecent')} onPress={p.clearRecent.ask} testID="clear-recent" />
          <FlatRow icon="info" title={p.version} />
        </Group>
      </Screen>
      <ChoiceSheet visible={sheet === 'quality'} onClose={close} title={t('settings:s26.photoQuality')} options={qualityChoices().map((o) => ({ value: o.value, label: o.label, sub: o.note }))} value={p.values.photoQuality} onChange={(v) => p.choose('photoQuality', v)} />
      <ChoiceSheet visible={sheet === 'seconds'} onClose={close} title={t('settings:s26.defaultTime')} options={timeChoices()} value={p.values.photoSeconds} onChange={(v) => p.choose('photoSeconds', v)} />
      <ChoiceSheet visible={sheet === 'theme'} onClose={close} title={t('settings:s26.theme')} options={themeChoices()} value={p.values.theme} onChange={(v) => p.choose('theme', v)} />
      <Dialog
        visible={p.clearRecent.asking}
        danger
        title={t('clearRecent.title')}
        body={t('clearRecent.body')}
        confirmLabel={t('actions.clear')}
        onConfirm={p.clearRecent.confirm}
        onCancel={p.clearRecent.cancel}
      />
    </>
  );
}

/** As drawn: no "›", for it opens no page. Without `onPress` it is only to read. */
function FlatRow({ icon, title, onPress, testID }: { icon: IconName; title: string; onPress?: () => void; testID?: string }) {
  const inside = (
    <>
      <IconWell icon={icon} size={32} />
      <Txt style={styles.text}>{title}</Txt>
    </>
  );
  if (!onPress)
    return (
      <View accessible accessibilityLabel={title} style={styles.row}>
        {inside}
      </View>
    );
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 53, paddingHorizontal: 14, paddingVertical: 8 },
  text: { flex: 1, minWidth: 0 },
});
