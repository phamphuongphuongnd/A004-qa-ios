/** S-15 "Slideshow": how long, in which order, with which music. The choices are remembered, the music is not. */
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { db, getSettings } from '@/db';
import { useSlideshowItems } from '@/features/library/viewing';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { roundMs, type PhotoSeconds } from '@/queue/photoTimer';
import { router } from '@/services/router';
import { cast, useCast } from '@/state';
import { Button, Chips, formatLength, goBack, Icon, IconWell, Note, openTvPicker, RADIUS, RouteSheet, SheetFrame, showToast, SwitchRow, Thumb, Txt, useColors, useLayoutInfo, useSheetFrameLook } from '@/ui';
import { smallPicture } from '@/sources/thumbs';

import { chooseMusic, musicName, setMusicChosen, type ChosenMusic } from './music';
import { manualChip, secondsChips } from './seconds';

const SHOWN = 4;

export function SlideshowSetup() {
  const items = useSlideshowItems();
  const look = useSheetFrameLook();
  // The system closed the app meanwhile and opened it again here: the photos are gone.
  const lost = !items.length;
  useEffect(() => {
    if (lost) goBack();
  }, [lost]);
  if (lost) return null;
  return (
    <SheetFrame hasFields {...look} onBackdropPress={goBack}>
      <Setup items={items} />
    </SheetFrame>
  );
}

function Setup({ items }: { items: readonly MediaItem[] }) {
  const [saved] = useState(() => getSettings(db));
  const [seconds, setSeconds] = useState<PhotoSeconds>(saved.photoSeconds);
  const [shuffle, setShuffle] = useState(saved.slideshowShuffle);
  const [repeat, setRepeat] = useState(saved.slideshowRepeat);
  const [music, setMusic] = useState<ChosenMusic | null>(null);
  const connected = useCast((s) => s.phase === 'connected' || s.phase === 'reconnecting');
  const noPhotos = useCast((s) => s.phase === 'connected' && s.tv?.capabilities.photo === false);

  const round = roundMs(items.length, seconds);
  const start = () => {
    setMusicChosen(music);
    const { result, truncated } = cast().startSlideshow(items, { seconds, shuffle, repeat, music: music?.items });
    if (truncated) showToast(t('toast.limit'));
    if (result === 'started') return router.replace('/player');
    goBack();
    // It starts by itself once a TV is there.
    if (result === 'needsTv') openTvPicker();
  };
  return (
    <RouteSheet
      title={t('player:s15.title')}
      onClose={goBack}
      footer={
        <>
          <Txt kind="caption" color="ink2" center>
            {round === null ? t('player:s15.manualNote') : t('player:s15.perRound', { duration: formatLength(round) })}
          </Txt>
          {noPhotos ? <Button full label={t('actions.chooseAnotherTv')} onPress={openTvPicker} /> : connected ? <Button full icon="play" label={t('player:s15.start')} onPress={start} /> : <Button full icon="tv" label={t('actions.chooseTv')} onPress={start} />}
        </>
      }
    >
      <Pile items={items} />
      {noPhotos ? <Note tone="warning" icon="info" text={t('player:iphone.airplayPhotos')} style={styles.note} /> : null}
      <Txt style={styles.label}>{t('player:s15.timePerPhoto')}</Txt>
      <Chips wrap label={t('player:s15.timePerPhoto')} items={secondsChips()} last={manualChip()} value={seconds} onChange={setSeconds} style={styles.chips} />
      <SwitchRow title={t('player:s12.shuffle')} value={shuffle} onChange={setShuffle} style={styles.switch} />
      <SwitchRow title={t('player:s12.repeat')} value={repeat} onChange={setRepeat} style={styles.switch} />
      <MusicCard music={music} onChange={() => chooseMusic(music, setMusic)} />
    </RouteSheet>
  );
}

/** A few of the photos, one over the other, and how many there are. */
function Pile({ items }: { items: readonly MediaItem[] }) {
  const c = useColors();
  return (
    <View style={styles.pile}>
      <View style={styles.thumbs} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {items.slice(0, SHOWN).map((item, i) => (
          <View key={item.key} style={[styles.thumb, { borderColor: c.surface, backgroundColor: c.surface2, marginLeft: i ? -14 : 0 }]}>
            {item.thumbUri ? <Image source={{ uri: smallPicture(item.thumbUri) }} contentFit="cover" accessible={false} style={styles.fill} /> : <Icon name="image" size={22} color="ink2" />}
          </View>
        ))}
      </View>
      <Txt style={styles.shrink}>{t('counts.photo', { count: items.length })}</Txt>
    </View>
  );
}

/**
 * "Choose music" under the name rather than beside it: big text, or a 320 dp phone, where "Background music" would have
 * some 75 dp beside the button and break inside the word ("Backgr / ound", emulator 18/12).
 */
export const musicButtonBelow = (width: number, stacked: boolean) => stacked || width < 360;

function MusicCard({ music, onChange }: { music: ChosenMusic | null; onChange: () => void }) {
  const c = useColors();
  const { width, stacked: big } = useLayoutInfo();
  const stacked = musicButtonBelow(width, big);
  const first = music?.items[0];
  const change = <Button size="sm" kind="text" label={t(first ? 'actions.change' : 'player:s15.chooseMusic')} onPress={onChange} />;
  return (
    <View style={[styles.card, { borderColor: c.line, backgroundColor: c.surface }]}>
      <View style={styles.cardLine}>
        {first ? <Thumb item={first} /> : <IconWell icon="music" />}
        <View style={styles.texts}>
          <Txt weight={600}>{t('player:s15.music')}</Txt>
          <Txt kind="caption" color="ink2" lines={2}>
            {musicName(music)}
          </Txt>
        </View>
        {stacked ? null : change}
      </View>
      {stacked ? change : null}
      <View style={styles.phone}>
        <Icon name="phone" size={16} color="ink2" />
        <Txt kind="caption" color="ink2" style={styles.shrink}>
          {t('player:s15.musicNote')}
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  shrink: { flexShrink: 1 },
  texts: { flex: 1, minWidth: 0 },
  pile: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingTop: 4, paddingBottom: 12 },
  thumbs: { flexDirection: 'row' },
  thumb: { width: 52, height: 52, borderRadius: RADIUS.thumb + 2, borderWidth: 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  note: { marginHorizontal: 24, marginBottom: 8 },
  label: { paddingHorizontal: 24, paddingTop: 4 },
  chips: { paddingHorizontal: 20 },
  switch: { paddingHorizontal: 24 },
  card: { marginHorizontal: 16, marginTop: 8, marginBottom: 4, padding: 12, paddingLeft: 16, borderWidth: 1, borderRadius: RADIUS.card, gap: 8 },
  cardLine: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  phone: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
