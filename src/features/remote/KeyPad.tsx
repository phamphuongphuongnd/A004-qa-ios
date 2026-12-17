/** The buttons of S-23 as drawn in design/hifi-2026-12-16: D-pad or touchpad, volume and channel columns, round keys, media keys. */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { t } from '@/i18n';
import type { RemoteKey } from '@/remotes';
import { Icon, SHADOW, Txt, useColors, type IconName } from '@/ui';
import { Label } from '@/ui/Txt';

import { MEDIA_HEIGHT, type RemoteFit } from './fit';
import { useRemoteKey, useTouchpad } from './keys';
import type { RemoteLayout } from './view';

interface KeyProps {
  name: RemoteKey;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Drawn on something that has its own edge: no card. */
  bare?: boolean;
}
/** Sinks under the finger. The TV hears it when the finger comes down (keys.ts). */
export function Key({ name, children, style, bare }: KeyProps) {
  const c = useColors();
  return (
    <Pressable
      testID={`key-${name}`}
      {...useRemoteKey(name)}
      style={({ pressed }) => [
        styles.center,
        !bare && { backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, boxShadow: SHADOW.card },
        pressed && { backgroundColor: c.surface3, boxShadow: 'none', transform: [{ scale: 0.95 }] },
        style,
      ]}
    >
      {children}
    </Pressable>
  );
}

/** Apart from all the others, in its own colour. */
export function PowerKey() {
  const c = useColors();
  return (
    <Key name="power" bare style={[styles.power, { backgroundColor: c.errorSoft }]}>
      <Icon name="power" color="error" />
    </Key>
  );
}

const ARROWS = [
  { name: 'up', side: 'top' },
  { name: 'down', side: 'bottom' },
  { name: 'left', side: 'left' },
  { name: 'right', side: 'right' },
] as const;

export function DPad({ size }: { size: number }) {
  const c = useColors();
  const ok = Math.round(size * 0.41);
  const depth = (size - ok) / 2;
  const span = Math.round(size * 0.5);
  return (
    <View testID="dpad" style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, boxShadow: '0 16px 36px -18px rgba(40,30,20,0.35)' }}>
      {ARROWS.map(({ name, side }) => {
        const level = side === 'left' || side === 'right';
        // −1: the border of the circle counts for positions inside it.
        const middle = (size - span) / 2 - 1;
        return (
          <Key
            key={name}
            name={name}
            bare
            style={[styles.arrow, { borderRadius: depth / 2, width: level ? depth : span, height: level ? span : depth, [side]: -1, [level ? 'top' : 'left']: middle }]}
          >
            <Icon name={name} size={28} width={2} />
          </Key>
        );
      })}
      <Key name="ok" bare style={[styles.arrow, { left: depth - 1, top: depth - 1, width: ok, height: ok, borderRadius: ok / 2, backgroundColor: c.ink, boxShadow: '0 6px 16px -6px rgba(0,0,0,0.5)' }]}>
        <Txt kind="title" weight={700} color="onInk" heading={false}>
          {t('remote:s23.keys.ok')}
        </Txt>
      </Key>
    </View>
  );
}

/** In the place of the D-pad. A finger that started here never scrolls the page. */
export function Touchpad({ height }: { height: number }) {
  const c = useColors();
  return (
    <View testID="touchpad" {...useTouchpad()} style={[styles.touchpad, { height, backgroundColor: c.surface, borderColor: c.line }]}>
      <Icon name="touchpad" size={32} color="ink3" />
      <Txt weight={600} center>
        {t('remote:s23.touchpad.swipe')}
      </Txt>
      <Txt kind="caption" color="ink2" center>
        {t('remote:s23.touchpad.tap')}
      </Txt>
    </View>
  );
}

/** "+ Vol −" */
function Column({ more, less, word, height }: { more: RemoteKey; less: RemoteKey; word: string; height: number }) {
  const c = useColors();
  return (
    <View style={[styles.column, { height, backgroundColor: c.surface, borderColor: c.line, boxShadow: SHADOW.card }]}>
      <Key name={more} bare style={[styles.half, styles.top]}>
        <Icon name="plus" />
      </Key>
      <Key name={less} bare style={[styles.half, styles.bottom]}>
        <Icon name="minus" />
      </Key>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Txt kind="micro" weight={700} color="ink2" lines={1}>
          {word}
        </Txt>
      </View>
    </View>
  );
}

const NAV: { name: Extract<RemoteKey, 'back' | 'home' | 'mute' | 'menu'>; icon: IconName }[] = [
  { name: 'back', icon: 'back' },
  { name: 'home', icon: 'home' },
  { name: 'mute', icon: 'mute' },
  { name: 'menu', icon: 'menu' },
];

/** 2 rows beside a column, else 1: what a TV does not have leaves no hole. */
export const keyRows = (l: RemoteLayout): 1 | 2 => (l.volume || l.channel ? 2 : 1);

/** "Vol", Back · Home · Mute · Menu, "Ch", and the media keys under them. */
export function KeyBlock({ layout, fit }: { layout: RemoteLayout; fit: RemoteFit }) {
  const rows = keyRows(layout);
  const height = fit.keyHeight * 2 + 8;
  const nav = NAV.filter(({ name }) => name === 'back' || name === 'home' || layout[name]);
  return (
    <View style={[styles.block, { gap: fit.gap }]}>
      <View style={styles.cluster}>
        {layout.volume ? <Column more="volumeUp" less="volumeDown" word={t('remote:s23.keys.volume')} height={height} /> : null}
        <View style={styles.nav}>
          {nav.map(({ name, icon }) => (
            <Key key={name} name={name} style={[styles.navKey, rows === 2 && styles.navHalf, { minHeight: fit.keyHeight }]}>
              <Icon name={icon} size={20} />
              <Label kind="micro" color="ink2">
                {t(`remote:s23.keys.${name}`)}
              </Label>
            </Key>
          ))}
        </View>
        {layout.channel ? <Column more="channelUp" less="channelDown" word={t('remote:s23.keys.channel')} height={height} /> : null}
      </View>
      {layout.media ? (
        <View style={styles.media}>
          <Key name="rewind" style={styles.mediaKey}>
            <Icon name="rewind" size={22} />
          </Key>
          <Key name="playPause" style={[styles.mediaKey, styles.row]}>
            <Icon name="play" size={20} />
            <Icon name="pause" size={20} />
          </Key>
          <Key name="fastForward" style={styles.mediaKey}>
            <Icon name="forward" size={22} />
          </Key>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row' },
  power: { width: 52, height: 52, borderRadius: 26 },
  arrow: { position: 'absolute' },
  touchpad: { alignSelf: 'stretch', borderRadius: 28, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 16 },
  column: { width: 64, borderRadius: 32, borderWidth: 1, overflow: 'hidden' },
  half: { flex: 1, minHeight: 48, alignSelf: 'stretch' },
  top: { justifyContent: 'flex-start', paddingTop: 12 },
  bottom: { justifyContent: 'flex-end', paddingBottom: 12 },
  block: { alignSelf: 'stretch' },
  cluster: { flexDirection: 'row', justifyContent: 'center', gap: 16, width: '100%', maxWidth: 420, alignSelf: 'center' },
  nav: { flexGrow: 1, flexShrink: 1, flexBasis: 0, maxWidth: 400, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  navKey: { flexGrow: 1, flexBasis: 72, borderRadius: 31, paddingVertical: 4, gap: 1 },
  navHalf: { flexBasis: '40%' },
  media: { flexDirection: 'row', justifyContent: 'center', gap: 12 },
  mediaKey: { flexBasis: 88, flexShrink: 1, height: MEDIA_HEIGHT, borderRadius: MEDIA_HEIGHT / 2 },
});
