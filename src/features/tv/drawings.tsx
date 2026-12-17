/** A TV and a phone, drawn: S-22, S-25. Pictures only, the screen reader passes over them. */
import { Image, StyleSheet, View } from 'react-native';

import { Icon, useColors, type IconName } from '@/ui';

const SCENE = require('../../../assets/test-tv/scene.jpg') as number;

const HIDE = { importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true } as const;

/** `icon` in place of the picture: a sound has none. */
export function TvDrawing({ width, icon }: { width: number; icon?: IconName }) {
  const c = useColors();
  return (
    <View {...HIDE} style={styles.center}>
      <View style={[styles.tv, { width, height: Math.round(width * 0.6), backgroundColor: c.player }]}>
        {icon ? <Icon name={icon} size={Math.round(width / 5)} color="onPlayer" /> : <Image source={SCENE} style={styles.picture} />}
      </View>
      <View style={[styles.stand, { width: width * 0.28, backgroundColor: c.player }]} />
    </View>
  );
}

export function PhoneDrawing() {
  return (
    <View {...HIDE} style={[styles.phone, { backgroundColor: useColors().player }]}>
      <Image source={SCENE} style={[styles.picture, styles.phonePicture]} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center' },
  tv: { borderRadius: 8, padding: 6, alignItems: 'center', justifyContent: 'center' },
  picture: { width: '100%', height: '100%', borderRadius: 3, resizeMode: 'cover' },
  stand: { height: 5, borderBottomLeftRadius: 4, borderBottomRightRadius: 4, marginTop: 3 },
  phone: { width: 70, height: 128, borderRadius: 12, padding: 4 },
  phonePicture: { borderRadius: 8 },
});
