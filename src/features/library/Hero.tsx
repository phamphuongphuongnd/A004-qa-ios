/** Top of an album, artist or folder: big cover with the name on it, then the two buttons. */
import { Image } from 'expo-image';
import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { t } from '@/i18n';
import { Button, Icon, Txt, useColors, useLayoutInfo, type IconName } from '@/ui';

import { castList } from './actions';
import type { ListLoader } from './listLoader';
import { useBusy } from './useBusy';

/** From clear to dark, so that white words can be read on a bright photo. */
function Shade() {
  const id = `hero${useId().replace(/\W/g, '')}`;
  const { black } = useColors();
  return (
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset={0.3} stopColor={black} stopOpacity={0} />
          <Stop offset={0.62} stopColor={black} stopOpacity={0.5} />
          <Stop offset={1} stopColor={black} stopOpacity={0.72} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

export function Hero({ uri, icon, title, sub }: { uri?: string; icon: IconName; title: string; sub: string }) {
  const c = useColors();
  return (
    <View style={[styles.hero, { backgroundColor: uri ? c.surface3 : c.surface2 }]}>
      {uri ? (
        <>
          <Image source={{ uri }} contentFit="cover" accessible={false} style={StyleSheet.absoluteFill} />
          <Shade />
        </>
      ) : (
        <View style={styles.icon}>
          <Icon name={icon} size={56} color="ink2" width={1.5} />
        </View>
      )}
      <Txt kind="display" color={uri ? 'onPhoto' : 'ink'} lines={3}>
        {title}
      </Txt>
      {sub ? (
        <Txt kind="label" color={uri ? 'onPhoto' : 'ink2'}>
          {sub}
        </Txt>
      ) : null}
    </View>
  );
}

/** "Cast all" / "Play all" and "Shuffle". `small`: the row over the songs of S-04. */
export function PlayButtons({ loader, music, small }: { loader: ListLoader; music?: boolean; small?: boolean }) {
  const { stacked } = useLayoutInfo();
  const [busy, run] = useBusy<'all' | 'shuffle'>();
  const size = small ? 'sm' : 'md';
  return (
    <View style={[styles.buttons, small && styles.small, stacked && styles.stacked]}>
      <Button
        size={size}
        icon={music ? 'play' : 'tv'}
        label={t(music ? 'actions.playAll' : 'actions.castAll')}
        busy={busy === 'all'}
        onPress={() => run('all', () => castList(loader))}
        style={small || stacked ? undefined : styles.main}
      />
      <Button size={size} kind="secondary" icon="shuffle" label={t('actions.shuffle')} busy={busy === 'shuffle'} onPress={() => run('shuffle', () => castList(loader, true))} />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { marginHorizontal: 16, minHeight: 212, borderRadius: 24, overflow: 'hidden', justifyContent: 'flex-end', paddingHorizontal: 18, paddingTop: 72, paddingBottom: 14 },
  icon: { position: 'absolute', left: 18, top: 18 },
  buttons: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 },
  small: { gap: 8, paddingTop: 0, paddingBottom: 0 },
  stacked: { flexWrap: 'wrap' },
  main: { flexGrow: 1 },
});
