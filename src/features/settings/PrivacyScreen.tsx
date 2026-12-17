/** S-28 Privacy & about, and the page "Open-source licenses" (product.md §5). */
import { FlatList, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { t } from '@/i18n';
import { router } from '@/services/router';
import { Divider, Group, Icon, Screen, SettingRow, TopBar, Txt, useBottomSpace } from '@/ui';

import { openPrivacyPolicy, PRIVACY_URL, promises } from './about';
import { ALL_LICENSES } from './licenses';
import { versionText } from './page';

export function PrivacyScreen() {
  return (
    <Screen scroll narrow header={<TopBar title={t('settings:s28.title')} />}>
      <View style={styles.app}>
        <Logo size={72} />
        <Txt kind="titleLg" center style={styles.name}>
          {t('app')}
        </Txt>
        <Txt kind="caption" color="ink2" center>
          {versionText()}
        </Txt>
      </View>
      <Txt kind="title" weight={700} style={styles.heading}>
        {t('settings:s28.heading')}
      </Txt>
      <View style={styles.gap}>
        <Group>
          <View style={styles.promises}>
            {promises().map((p) => (
              <View key={p} style={styles.promise}>
                <Icon name="ok" size={22} color="accent" />
                <Txt style={styles.grow}>{p}</Txt>
              </View>
            ))}
          </View>
        </Group>
        <Group>
          {PRIVACY_URL ? <SettingRow title={t('settings:s28.privacyPolicy')} onPress={openPrivacyPolicy} /> : null}
          <SettingRow title={t('settings:s28.licenses')} onPress={() => router.push('/settings/licenses')} />
        </Group>
      </View>
      <Txt kind="caption" color="ink2" style={styles.small}>
        {t('settings:s28.trademarks')}
      </Txt>
    </Screen>
  );
}

/** design/hifi-2026-12-16/logo/icon.svg. Its own colours, light and dark. */
function Logo({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none" accessible={false} importantForAccessibility="no">
      <Rect width={64} height={64} rx={16} fill="#1F6B4F" />
      <Rect x={13} y={17} width={38} height={26} rx={5} stroke="#FFFFFF" strokeWidth={3.2} />
      <Path d="M17 39l8-9 5 5 6-7 11 11" stroke="#FFFFFF" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={40} cy={25} r={2.8} fill="#FFFFFF" />
      <Path d="M24 50h16" stroke="#FFFFFF" strokeWidth={3.2} strokeLinecap="round" />
    </Svg>
  );
}

export function LicensesScreen() {
  const bottom = useBottomSpace('page');
  return (
    <Screen narrow header={<TopBar title={t('settings:s28.licenses')} />}>
      <FlatList
        data={ALL_LICENSES}
        keyExtractor={(l) => l.name}
        initialNumToRender={16}
        ItemSeparatorComponent={Line}
        contentContainerStyle={{ paddingBottom: bottom }}
        renderItem={({ item }) => (
          <View accessible accessibilityLabel={`${item.name}, ${item.license}`} style={styles.license}>
            <Txt>{item.name}</Txt>
            <Txt kind="caption" color="ink2">
              {item.license}
            </Txt>
          </View>
        )}
      />
    </Screen>
  );
}
const Line = () => <Divider style={styles.line} />;

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  app: { alignItems: 'center', paddingTop: 16 },
  name: { marginTop: 12 },
  heading: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 10 },
  gap: { gap: 12 },
  promises: { paddingVertical: 6 },
  promise: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingVertical: 9 },
  small: { paddingHorizontal: 24, paddingTop: 16 },
  license: { paddingHorizontal: 20, paddingVertical: 10 },
  line: { marginVertical: 0, marginHorizontal: 20 },
});
