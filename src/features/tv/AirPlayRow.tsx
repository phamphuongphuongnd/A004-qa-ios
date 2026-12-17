/** "AirPlay" in S-10. Only Apple's own button may open the list of receivers, so it lies, invisible, over the whole row. */
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { AirPlayButton, airPlayProvider } from '@/targets/airplay';
import type { TargetDevice } from '@/targets/types';
import { IconWell, Row } from '@/ui';

/** iPhone names the receiver a moment after its list is closed. */
const NAMED_MS = 3_000;

export function AirPlayRow({ onPicked }: { onPicked: (device: TargetDevice) => void }) {
  if (!AirPlayButton) return null;
  const closed = () => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), NAMED_MS);
    // Nothing chosen = nothing reported. A receiver that was on before the app opened counts only now, after this tap.
    void airPlayProvider.discover((device) => {
      clearTimeout(timer);
      stop.abort();
      onPicked(device);
    }, stop.signal);
  };
  return (
    <View>
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Row lead={<IconWell icon="airplay" />} title={t('casting:s10.kind.airplay')} chevron />
      </View>
      <AirPlayButton accessibilityLabel={t('casting:s10.kind.airplay')} tint="transparent" activeTint="transparent" prioritizeVideoDevices onEndPresentingRoutes={closed} style={StyleSheet.absoluteFill} />
    </View>
  );
}
