import { Pressable, StyleSheet, View } from 'react-native';

import type { CastPhase } from '@/state';

import { Icon, Spinner } from './Icon';
import { useLayoutInfo } from './layout';
import { tvButtonText, useTvButton } from './player';
import { useColors } from './theme';
import { HIT, type ColorName } from './tokens';
import { Txt } from './Txt';

const LOOK: Record<CastPhase, { bg: ColorName; fg: ColorName }> = {
  disconnected: { bg: 'surface2', fg: 'ink' },
  connecting: { bg: 'surface2', fg: 'ink' },
  connected: { bg: 'accentSoft', fg: 'accent' },
  reconnecting: { bg: 'warningSoft', fg: 'warning' },
};

/** The four states from plain values (qa gallery). In the app: `<TvButton>`. */
export function TvButtonView({ phase, name, onPress }: { phase: CastPhase; name: string | null; onPress: () => void }) {
  const c = useColors();
  const { width, fontScale } = useLayoutInfo();
  // "Connecting…" is never cut, at any text size; a long name is.
  const maxWidth = Math.min(width * 0.7, (width < 360 ? 136 : 168) * Math.max(1, fontScale));
  const { bg, fg } = LOOK[phase];
  const { word, spoken, waiting } = tvButtonText(phase, name);
  return (
    <Pressable
      testID="tv-button"
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ busy: waiting }}
      onPress={onPress}
      style={({ pressed }) => [styles.hit, { maxWidth, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.pill, { backgroundColor: c[bg] }]}>
        {waiting ? <Spinner size={16} color={fg} /> : <Icon name="tv" size={18} color={fg} width={phase === 'connected' ? 2 : 1.75} />}
        <Txt kind="label" color={fg} lines={1} style={styles.word}>
          {word}
        </Txt>
      </View>
    </Pressable>
  );
}

/** In the header of Library, Saved and their pages (product.md §4.2). Opens S-10. */
export function TvButton() {
  const { phase, name, open } = useTvButton();
  return <TvButtonView phase={phase} name={name} onPress={open} />;
}

const styles = StyleSheet.create({
  hit: { minHeight: HIT, minWidth: HIT, justifyContent: 'center', flexShrink: 1 },
  pill: { minHeight: 36, borderRadius: 18, paddingLeft: 10, paddingRight: 13, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 6 },
  word: { flexShrink: 1 },
});
