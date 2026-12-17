/** The dark screens: S-12 and S-16 with the photo blurred behind them, S-19 plain black. Everything inside uses the dark colours. */
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useId, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { AppearanceProvider } from './appearance';
import { useSystemBarsStyle } from './systemBars';
import { useColors } from './theme';

interface StageProps {
  /** The small picture of what is on the TV. */
  uri?: string;
  /** Black, nothing behind (S-19). */
  plain?: boolean;
  children: ReactNode;
}
export function Stage(props: StageProps) {
  // Another page over this one (the queue) has the app's own bars again.
  const front = useIsFocused();
  return (
    <>
      {front ? <LightBars /> : null}
      <StageView {...props} />
    </>
  );
}
/** White icons in the bars while a dark screen is in front. */
function LightBars() {
  useSystemBarsStyle(true);
  return <StatusBar style="light" />;
}

/** Without the bars: qa gallery. */
export function StageView({ uri, plain, children }: StageProps) {
  return (
    <AppearanceProvider preference="dark">
      <Dark uri={uri} plain={plain}>
        {children}
      </Dark>
    </AppearanceProvider>
  );
}

function Dark({ uri, plain, children }: StageProps) {
  const c = useColors();
  return (
    <View style={[styles.fill, { backgroundColor: plain ? c.black : c.bg }]}>
      {uri && !plain ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip]}>
          <Image source={{ uri }} blurRadius={24} contentFit="cover" accessible={false} transition={300} style={styles.photo} />
          <Shade />
        </View>
      ) : null}
      {children}
    </View>
  );
}

/** Dark enough everywhere for the words over a white photo, darker towards the buttons. theme.test.ts has the numbers. */
export const SHADE = [
  [0, 0.62],
  [0.4, 0.68],
  [0.7, 0.88],
  [1, 0.95],
] as const;
function Shade() {
  const id = `shade${useId().replace(/\W/g, '')}`;
  const { bg } = useColors();
  return (
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          {SHADE.map(([at, part]) => (
            <Stop key={at} offset={at} stopColor={bg} stopOpacity={part} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: 'hidden' },
  photo: { position: 'absolute', left: -40, right: -40, top: -40, bottom: -40 },
});
