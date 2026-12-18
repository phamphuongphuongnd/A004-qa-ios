/** "Music" of S-16: what plays on this phone, its volume, other music. The photos go on by themselves. */
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { cast, useCast, useMusic } from '@/state';
import { Bar, Button, IconButton, IconWell, Sheet, Thumb, Txt, useCloseSheet, useSlider } from '@/ui';

import { chooseMusic, musicChosen, setMusicChosen } from './music';

/** Opens "Choose music" and gives the answer to the slideshow that runs. */
export function changeMusic(): void {
  chooseMusic(musicChosen(), (m) => {
    setMusicChosen(m);
    cast().setMusic(m?.items ?? []);
  });
}

export function MusicSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t('player:s16.music')} footer={<Change />}>
      <Now />
      <Volume />
    </Sheet>
  );
}

function Now() {
  const { item, playing } = useMusic();
  // The music waits for the photos (product.md §3.3): nothing to press while they stand still.
  const still = useCast((s) => s.status === 'paused');
  const first = item ?? musicChosen()?.items[0] ?? null;
  return (
    <View style={styles.now}>
      {first ? <Thumb item={first} size={56} /> : <IconWell icon="music" />}
      <View style={styles.texts}>
        <Txt weight={600} lines={2}>
          {first?.name ?? t('player:s15.none')}
        </Txt>
        <Txt kind="caption" color="ink2">
          {t('player:s16.playingOnPhone')}
        </Txt>
      </View>
      <IconButton testID="music-play" icon={playing ? 'pause' : 'play'} bg="surface2" label={t(playing ? 'player:s12.pause' : 'player:s12.play')} disabled={still} onPress={() => (playing ? cast().pauseMusic() : cast().resumeMusic())} />
    </View>
  );
}

function Volume() {
  const { volume } = useMusic();
  const set = (v: number) => cast().setMusicVolume(v);
  const s = useSlider({ value: volume, onCommit: set, onDrag: (v) => v !== null && set(v), label: t('player:s16.phoneVolume'), valueText: `${Math.round(volume * 100)}%` });
  return (
    <View style={styles.volume}>
      <Txt kind="label" color="ink2">
        {t('player:s16.phoneVolume')}
      </Txt>
      <Bar at={s.at} bar={s.bar} />
    </View>
  );
}

function Change() {
  const close = useCloseSheet();
  return <Button full kind="secondary" icon="music" label={t('player:s16.changeMusic')} onPress={() => close(changeMusic)} />;
}

const styles = StyleSheet.create({
  now: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 24, paddingVertical: 8 },
  texts: { flex: 1, minWidth: 0 },
  volume: { paddingHorizontal: 24, paddingTop: 8 },
});
