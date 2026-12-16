/** Seek bar and volume of S-12, the floating volume bar, and a plain bar for anything else. 4 high to see, 48 to touch. */
import { usePathname } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCast } from '@/state';

import { IconButton } from './Button';
import { Icon } from './Icon';
import { useSeekBar, useVolumeBar } from './player';
import { useColors } from './theme';
import { SHADOW } from './tokens';
import { Txt } from './Txt';

const KNOB = 14;

/** Only the drawing: `at` and `bar` come from `useSlider`, `useSeekBar`, `useVolumeBar` (their `knob` = 14 when `knob`). */
export function Bar({ at, bar, knob, locked }: { at: number; bar: ViewProps; knob?: boolean; locked?: boolean }) {
  const c = useColors();
  const part = `${Math.round(at * 1000) / 10}%` as const;
  return (
    <View {...bar} style={styles.hit}>
      <View pointerEvents="none" style={[styles.track, { backgroundColor: c.track, opacity: locked ? 0.5 : 1 }]}>
        <View style={[styles.part, { width: part, backgroundColor: c.ink }]} />
      </View>
      {knob && !locked ? (
        <View pointerEvents="none" style={styles.rail}>
          <View style={[styles.knob, { left: part, backgroundColor: c.ink }]} />
        </View>
      ) : null}
    </View>
  );
}

/** From plain values (qa gallery). */
export function SeekBarView({ at, bar, time, total, locked }: { at: number; bar: ViewProps; time: string; total: string; locked?: boolean }) {
  return (
    <View>
      <Bar at={at} bar={bar} knob locked={locked} />
      <View style={styles.times} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Txt kind="micro" nums color="ink2">
          {time}
        </Txt>
        <Txt kind="micro" nums color="ink2">
          {total}
        </Txt>
      </View>
    </View>
  );
}

/** S-12. Follows the TV by itself; a component of its own, so only it is drawn again every second. */
export function SeekBar() {
  return <SeekBarView {...useSeekBar(KNOB)} />;
}

/** S-12: mute, bar, "60". A TV that keeps its volume to itself: the sentence instead. */
export function VolumeBar({ style }: { style?: StyleProp<ViewStyle> }) {
  const v = useVolumeBar();
  if (v.own) {
    return (
      <View style={[styles.volume, style]}>
        <Txt kind="caption" color="ink2" center style={styles.own}>
          {v.why}
        </Txt>
      </View>
    );
  }
  return (
    <View style={[styles.volume, style]}>
      <IconButton icon={v.muted ? 'mute' : 'volume'} size={22} label={v.muteLabel} on={v.muted} onPress={v.toggleMute} />
      <View style={styles.grow}>
        <Bar at={v.at} bar={v.bar} locked={v.locked} />
      </View>
      <Txt kind="micro" nums color="ink2" style={styles.percent} accessible={false} importantForAccessibility="no">
        {Math.round(v.at * 100)}
      </Txt>
    </View>
  );
}

/** Only the drawing of the floating bar. */
export function VolumeToast({ at, tv }: { at: number; tv: string }) {
  const c = useColors();
  return (
    <View style={[styles.toast, { backgroundColor: c.player, boxShadow: SHADOW.float }]}>
      <Icon name="tv" size={20} color="accentOnDark" />
      <View style={[styles.track, styles.grow, { backgroundColor: c.playerTrack }]}>
        <View style={[styles.part, { width: `${Math.round(at * 100)}%`, backgroundColor: c.onPlayer }]} />
      </View>
      <Txt kind="label" color="onPlayer" lines={1} style={styles.toastName}>
        {tv}
      </Txt>
    </View>
  );
}

const SHOWN_MS = 2000;
/** Once, at the root (product.md §4.2): the phone's volume buttons move the TV's volume; on S-12 its own bar shows it. */
export function VolumeOverlay() {
  const keys = useCast((s) => s.volumeKeys);
  const seen = useRef(keys);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (keys === seen.current) return;
    seen.current = keys;
    setShown(true);
    const off = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(off);
  }, [keys]);
  return shown ? <Floating /> : null;
}
function Floating() {
  const top = useSafeAreaInsets().top + 8;
  const path = usePathname();
  const tv = useCast((s) => s.tv?.name ?? null);
  const volume = useCast((s) => (s.muted ? 0 : (s.volume ?? 0)));
  if (!tv || path === '/player') return null;
  return (
    <View pointerEvents="none" style={[styles.floating, { top }]}>
      <VolumeToast at={volume} tv={tv} />
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  hit: { minHeight: 48, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  part: { height: 4, borderRadius: 2 },
  rail: { position: 'absolute', left: 0, right: KNOB, top: 17, height: KNOB },
  knob: { position: 'absolute', width: KNOB, height: KNOB, borderRadius: KNOB / 2, boxShadow: '0 2px 6px rgba(0,0,0,0.4)' },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -12 },
  volume: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  percent: { minWidth: 30, textAlign: 'right' },
  own: { flex: 1 },
  floating: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: { width: '100%', maxWidth: 360, minHeight: 48, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  toastName: { maxWidth: '50%' },
});
