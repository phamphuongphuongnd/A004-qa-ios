import { memo, useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { SOLIDS, STROKES, type IconName, type SolidName } from './iconPaths';
import { useColors } from './theme';
import type { ColorName } from './tokens';

export type { IconName } from './iconPaths';

const isSolid = (name: IconName): name is SolidName => name in SOLIDS;

/** Decoration only: the button or row around it has the words for the screen reader. Does not grow with the text. */
export const Icon = memo(function Icon({ name, size = 24, color = 'ink', width = 1.75 }: { name: IconName; size?: number; color?: ColorName; width?: number }) {
  const paint = useColors()[color];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false} importantForAccessibility="no">
      {isSolid(name) ? (
        <Path d={SOLIDS[name]} fill={paint} />
      ) : (
        STROKES[name].map((d) => <Path key={d} d={d} stroke={paint} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />)
      )}
    </Svg>
  );
});

/** Something is going on. `label` is spoken; leave it out where words beside it say so ("Connecting…"). */
export function Spinner({ size = 20, color = 'accent', label }: { size?: number; color?: ColorName; label?: string }) {
  const paint = useColors()[color];
  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const spin = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }));
    spin.start();
    return () => spin.stop();
  }, [turn]);
  return (
    <View accessible={!!label} accessibilityRole={label ? 'progressbar' : undefined} accessibilityLabel={label} importantForAccessibility={label ? 'yes' : 'no-hide-descendants'} accessibilityElementsHidden={!label}>
      <Animated.View style={{ width: size, height: size, transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={9} stroke={paint} strokeWidth={2.25} opacity={0.25} />
          <Path d="M21 12a9 9 0 0 0-9-9" stroke={paint} strokeWidth={2.25} strokeLinecap="round" />
        </Svg>
      </Animated.View>
    </View>
  );
}
