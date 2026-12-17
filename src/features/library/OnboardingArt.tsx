/** The three pictures of S-01, drawn on the 328 × 330 board of the mockup and scaled to the room there is. Decoration: never spoken. */
import { Image, type ImageSource } from 'expo-image';
import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Icon, useColors } from '@/ui';

const BOARD = { width: 328, height: 330 };
const PICS = {
  family: require('../../../assets/onboarding/beach_family.webp') as ImageSource,
  familySquare: require('../../../assets/onboarding/beach_family_sq.webp') as ImageSource,
  lake: require('../../../assets/onboarding/lake_morning.webp') as ImageSource,
};
const GRID = [
  require('../../../assets/onboarding/balloons.webp'),
  require('../../../assets/onboarding/aerial_beach.webp'),
  require('../../../assets/onboarding/birthday_cake.webp'),
  require('../../../assets/onboarding/cat_window.webp'),
  require('../../../assets/onboarding/dinner_table.webp'),
  require('../../../assets/onboarding/lanterns.webp'),
  require('../../../assets/onboarding/terraces.webp'),
  require('../../../assets/onboarding/beach_sunset.webp'),
  require('../../../assets/onboarding/city_night.webp'),
] as ImageSource[];

const SCENES = [PhotoFlies, SameWifi, Locked];

export function OnboardingArt({ page, width, height }: { page: number; width: number; height: number }) {
  const c = useColors();
  const Scene = SCENES[page]!;
  const scale = Math.min(width / BOARD.width, height / BOARD.height);
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.box, { width, height, backgroundColor: c.surface2 }]}>
      {page === 0 ? <Glow /> : null}
      <View style={[BOARD, { transform: [{ scale }] }]}>
        <Scene />
      </View>
    </View>
  );
}

/** A TV or a phone: a dark frame around a picture. */
function Device({ source, pad, radius, style }: { source: ImageSource; pad: number; radius: number; style: ViewStyle }) {
  const c = useColors();
  return (
    <View style={[styles.at, styles.shadow, { backgroundColor: c.black, padding: pad, borderRadius: radius }, style]}>
      <Image source={source} contentFit="cover" style={[styles.fill, { borderRadius: radius - pad }]} />
    </View>
  );
}

function Disc({ size, style, children }: { size: number; style: ViewStyle; children: ReactNode }) {
  return <View style={[styles.at, styles.shadow, styles.center, { width: size, height: size, borderRadius: size / 2 }, style]}>{children}</View>;
}

function Glow() {
  const c = useColors();
  return (
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Defs>
        <RadialGradient id="glow" cx="70%" cy="20%" rx="120%" ry="90%">
          <Stop offset="0" stopColor={c.surface} />
          <Stop offset="1" stopColor={c.surface3} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#glow)" />
    </Svg>
  );
}

function PhotoFlies() {
  const c = useColors();
  return (
    <>
      <View style={[styles.at, styles.stand, { backgroundColor: c.grab }]} />
      <Device source={PICS.family} pad={6} radius={10} style={{ left: 96, top: 44, width: 212, height: 128 }} />
      <Device source={PICS.familySquare} pad={5} radius={18} style={{ left: 30, top: 150, width: 92, height: 170, transform: [{ rotate: '-8deg' }] }} />
      <Svg width={BOARD.width} height={BOARD.height} style={styles.at}>
        <Path d="M110 168 C 120 110, 150 92, 196 104" fill="none" stroke={c.accent} strokeWidth={2.5} strokeDasharray="2 7" strokeLinecap="round" />
      </Svg>
      <View style={[styles.at, styles.shadow, styles.flying, { borderColor: c.onPhoto }]}>
        <Image source={PICS.familySquare} contentFit="cover" style={[styles.fill, { borderRadius: 5 }]} />
      </View>
    </>
  );
}

function SameWifi() {
  const c = useColors();
  return (
    <>
      <View style={[styles.at, styles.ring, { left: 24, top: 30, width: 280, height: 280, borderColor: c.accent, opacity: 0.18 }]} />
      <View style={[styles.at, styles.ring, { left: 64, top: 70, width: 200, height: 200, borderColor: c.accent, opacity: 0.28 }]} />
      <Disc size={48} style={{ left: 140, top: 44, backgroundColor: c.primary }}>
        <Icon name="wifi" size={24} color="onPrimary" />
      </Disc>
      <Device source={PICS.lake} pad={5} radius={9} style={{ left: 142, top: 132, width: 150, height: 92 }} />
      <Device source={PICS.lake} pad={4} radius={14} style={{ left: 62, top: 150, width: 64, height: 118 }} />
    </>
  );
}

function Locked() {
  const c = useColors();
  return (
    <>
      <View style={styles.grid}>
        {GRID.map((source, i) => (
          <Image key={i} source={source} contentFit="cover" style={styles.tile} />
        ))}
      </View>
      <Disc size={72} style={{ left: (BOARD.width - 72) / 2, top: (BOARD.height - 72) / 2, backgroundColor: c.surface }}>
        <Icon name="lock" size={30} color="accent" />
      </Disc>
    </>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 28, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  at: { position: 'absolute' },
  fill: { width: '100%', height: '100%' },
  center: { alignItems: 'center', justifyContent: 'center' },
  shadow: { boxShadow: '0 14px 30px -10px rgba(60,40,20,0.45)' },
  stand: { left: 180, top: 170, width: 44, height: 16, borderBottomLeftRadius: 6, borderBottomRightRadius: 6 },
  flying: { left: 122, top: 96, width: 46, height: 46, borderRadius: 8, borderWidth: 3, transform: [{ rotate: '10deg' }] },
  ring: { borderRadius: 140, borderWidth: 2 },
  grid: { position: 'absolute', left: 16, top: 21, width: 300, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tile: { width: 94, height: 92, borderRadius: 12 },
});
