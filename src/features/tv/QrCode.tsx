import makeQr from 'qrcode-generator';
import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/** Always black on white, in the dark theme too: many cameras do not read it the other way round. The white edge belongs to it. */
export const QrCode = memo(function QrCode({ text, size = 104 }: { text: string; size?: number }) {
  const { path, count } = useMemo(() => qrPath(text), [text]);
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.paper}>
      <Svg width={size} height={size} viewBox={`0 0 ${count} ${count}`}>
        <Path d={path} fill="#000000" />
      </Svg>
    </View>
  );
});

export function qrPath(text: string): { path: string; count: number } {
  const qr = makeQr(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      const from = x;
      while (x < count && qr.isDark(y, x)) x++;
      if (x > from) path += `M${from} ${y}h${x - from}v1h${from - x}z`;
    }
  }
  return { path, count };
}

const styles = StyleSheet.create({ paper: { backgroundColor: '#FFFFFF', borderRadius: 16, padding: 14 } });
