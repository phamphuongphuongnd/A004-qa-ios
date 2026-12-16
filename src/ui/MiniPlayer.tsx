import { useIsFocused } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { t } from '@/i18n';
import { currentEntry } from '@/queue/queue';
import { useCast, type PlayerView } from '@/state';

import { IconButton } from './Button';
import { Icon, Spinner } from './Icon';
import { atLeastScale } from './layout';
import { Thumb } from './Media';
import { useMiniPlayer, useProgress, usePullUp, type MiniPlayerState } from './player';
import { useColors } from './theme';
import { CONTENT_MAX, RADIUS, SHADOW } from './tokens';
import { Txt } from './Txt';

/** The sign before the second line. None: nothing is on a TV. */
function Sign({ view }: { view: PlayerView }) {
  switch (view) {
    case 'connecting':
    case 'loading':
      return <Spinner size={13} color="accentOnDark" />;
    case 'reconnecting':
      return <Spinner size={13} color="warningOnDark" />;
    case 'failed':
      return <Icon name="warn" size={14} color="warningOnDark" width={2} />;
    case 'ready':
    case 'playing':
    case 'paused':
      return <Icon name="tv" size={13} color="accentOnDark" width={2} />;
    default:
      return null;
  }
}

/** From plain values (qa gallery). Three things to reach with a screen reader: the film, Pause, Next. */
export function MiniPlayerView({ item, view, line, pause, next, open, toggle, goNext, progress }: Omit<MiniPlayerState, 'progress'> & { /** `<ProgressLine>`; a photo has none. */ progress?: ReactNode }) {
  const c = useColors();
  const pull = usePullUp(open);
  // With very big text Next would leave no room for the name; it is on S-12.
  const roomy = !atLeastScale(useWindowDimensions().fontScale, 1.6);
  const trouble = view === 'reconnecting' || view === 'failed';
  return (
    <View testID="mini-player" {...pull} style={[styles.card, { backgroundColor: c.player, boxShadow: SHADOW.float }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${item.name}, ${line}`} accessibilityHint={t('a11y.openPlayer')} onPress={open} style={({ pressed }) => [styles.open, { opacity: pressed ? 0.7 : 1 }]}>
        <Thumb item={item} />
        <View style={styles.texts}>
          <Txt kind="label" color="onPlayer" lines={1}>
            {item.name}
          </Txt>
          <View style={styles.line}>
            <Sign view={view} />
            <Txt kind="micro" weight={500} color={trouble ? 'warningOnDark' : 'onPlayer2'} lines={1} style={styles.shrink}>
              {line}
            </Txt>
          </View>
        </View>
      </Pressable>
      <IconButton icon={pause ? 'pause' : 'play'} size={26} color="onPlayer" label={t(pause ? 'player:s12.pause' : 'player:s12.play')} onPress={toggle} />
      {roomy ? <IconButton icon="next" size={24} color="onPlayer" disabled={!next} label={t('player:s12.next')} onPress={goNext} style={styles.next} /> : null}
      {progress}
    </View>
  );
}

/** Silent: S-12 tells the time. */
export function ProgressLine({ part }: { part: number }) {
  const c = useColors();
  return (
    <View testID="mini-progress" pointerEvents="none" style={[styles.track, { backgroundColor: c.playerTrack }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={[styles.done, { width: `${Math.round(part * 1000) / 10}%`, backgroundColor: c.accentOnDark }]} />
    </View>
  );
}
/** Drawn alone, once a second. */
function LiveProgress() {
  return <ProgressLine part={useProgress()} />;
}

/** `<Screen tab>` and `<Screen under>` draw it; screens do not. Each tab has its own: only the one in front counts seconds. */
export function MiniPlayer() {
  const m = useMiniPlayer();
  const front = useIsFocused();
  if (!m) return null;
  const { progress, ...rest } = m;
  return (
    <View pointerEvents="box-none" style={styles.float}>
      <MiniPlayerView {...rest} progress={progress && front ? <LiveProgress /> : null} />
    </View>
  );
}

const GAP = 8;
/** Room the floating mini-player takes at the bottom of a tab: 0 without a queue. */
export function useMiniSpace(): number {
  const shown = useCast((s) => !!currentEntry(s.queue));
  const { fontScale } = useWindowDimensions();
  return shown ? Math.max(64, Math.ceil(36 * fontScale) + 16) + GAP : 0;
}

const styles = StyleSheet.create({
  float: { position: 'absolute', left: GAP, right: GAP, bottom: GAP, alignItems: 'center' },
  card: { width: '100%', maxWidth: CONTENT_MAX, minHeight: 64, borderRadius: RADIUS.mini, flexDirection: 'row', alignItems: 'center', paddingRight: 6 },
  open: { flex: 1, minWidth: 0, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 8, paddingVertical: 8 },
  texts: { flex: 1, minWidth: 0 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  shrink: { flexShrink: 1 },
  next: { marginLeft: -4 },
  track: { position: 'absolute', left: 14, right: 14, bottom: 0, height: 3, borderRadius: 2, overflow: 'hidden' },
  done: { height: 3, borderRadius: 2 },
});
