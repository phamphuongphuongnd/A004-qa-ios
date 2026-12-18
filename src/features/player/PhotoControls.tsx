/** The lower half of S-16: which photo, how long it stays, the big buttons, tools. One photo alone has its name and ♡ as in S-12. */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { MANUAL } from '@/queue/photoTimer';
import { router } from '@/services/router';
import { cast, useCast, usePhotoProgress } from '@/state';
import { Chips, CONTENT_MAX, Sheet, ToolButton, ToolRow, Txt, useCloseSheet, useColors } from '@/ui';

import { blocked, Heart, Stop, Title, Transport, useBlocked } from './Controls';
import { OnPage } from './onPage';
import { changeMusic, MusicSheet } from './slideshow/MusicSheet';
import { manualChip, secondsChips } from './slideshow/seconds';

export function PhotoControls({ item }: { item: MediaItem }) {
  const total = useCast((s) => s.queue.entries.length);
  return (
    <View style={styles.controls}>
      {total > 1 ? <Place item={item} total={total} /> : <Title item={item} />}
      <Transport />
      <Tools />
      <Stop />
    </View>
  );
}

/** "3 of 24", the album, ♡, and the line under them. */
function Place({ item, total }: { item: MediaItem; total: number }) {
  const index = useCast((s) => s.queue.index);
  return (
    <View style={styles.place}>
      <View style={styles.line}>
        <Txt kind="titleLg" nums accessibilityLabel={`${t('player:s12.photoOf', { n: index + 1, total })}, ${item.name}`}>
          {t('player:s12.photoOf', { n: index + 1, total })}
        </Txt>
        <Txt kind="label" weight={500} color="ink2" lines={1} style={styles.album}>
          {item.folder ?? ''}
        </Txt>
        <Heart item={item} />
      </View>
      <Line index={index} total={total} />
    </View>
  );
}

/** The only part drawn again several times a second. A photo on its way to the TV has shown nothing yet. */
function Line({ index, total }: { index: number; total: number }) {
  return <PhotoLine index={index} total={total} part={usePhotoProgress() ?? 0} />;
}

/** From here the pieces are too thin to count. */
export const PIECES_MAX = 30;
/** One piece per photo; the current one fills while it is on the TV. Long lists: one bar, for the current photo alone. */
export function PhotoLine({ index, total, part }: { index: number; total: number; part: number }) {
  const c = useColors();
  const pieces = total <= PIECES_MAX ? total : 1;
  const at = total <= PIECES_MAX ? index : 0;
  return (
    <View testID="photo-line" style={styles.pieces} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {Array.from({ length: pieces }, (_, i) => (
        <View key={i} style={[styles.piece, { backgroundColor: c.track }]}>
          {i <= at ? <View style={[styles.fill, { width: i < at ? '100%' : `${Math.round(part * 100)}%`, backgroundColor: c.ink }]} /> : null}
        </View>
      ))}
    </View>
  );
}

function Tools() {
  const why = useBlocked();
  const offline = useCast((s) => s.phase === 'disconnected');
  const seconds = useCast((s) => s.photoSeconds);
  const total = useCast((s) => s.queue.entries.length);
  const music = useCast((s) => s.hasMusic);
  const [speed, setSpeed] = useState(false);
  const [sounds, setSounds] = useState(false);
  return (
    <ToolRow>
      <ToolButton icon="rotate" label={t('player:s16.rotate')} onPress={() => void cast().rotate()} {...blocked(why)} />
      {total > 1 ? <ToolButton testID="speed" icon="timer" label={seconds === MANUAL ? t('player:s16.manual') : t('player:s16.secondsEach', { seconds })} onPress={() => setSpeed(true)} {...blocked(why)} /> : null}
      {total > 1 ? <ToolButton testID="music" icon="music" on={music} label={t('player:s16.music')} onPress={() => (music ? setSounds(true) : changeMusic())} {...blocked(why)} /> : null}
      <ToolButton icon="queue" label={t('player:s12.queue')} onPress={() => router.push('/queue')} {...blocked(offline ? null : why)} />
      <OnPage>
        <MusicSheet visible={sounds} onClose={() => setSounds(false)} />
        <Sheet visible={speed} onClose={() => setSpeed(false)} title={t('player:s16.speed')}>
          <Speeds value={seconds} />
        </Sheet>
      </OnPage>
    </ToolRow>
  );
}
function Speeds({ value }: { value: number }) {
  const close = useCloseSheet();
  return <Chips<number> wrap label={t('player:s15.timePerPhoto')} items={secondsChips()} last={manualChip()} value={value} onChange={(s) => close(() => cast().setPhotoSeconds(s))} style={styles.chips} />;
}

const styles = StyleSheet.create({
  controls: { width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center', gap: 10 },
  place: { paddingHorizontal: 24 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, marginRight: -10 },
  album: { flex: 1, textAlign: 'right' },
  pieces: { flexDirection: 'row', gap: 4, height: 3 },
  piece: { flex: 1, borderRadius: 1.5, overflow: 'hidden' },
  fill: { height: 3 },
  chips: { paddingHorizontal: 20, paddingBottom: 8 },
});
