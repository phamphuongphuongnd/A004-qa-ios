/** The lower half of S-12 for films and music: name, seek bar, the big buttons, volume, tools, "Stop casting". Always in this order. */
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { db, isFavorite, toggleFavorite, useLive } from '@/db';
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';
import { canGoNext, cast, playerView, showsPause, useCast } from '@/state';
import { Button, CONTENT_MAX, goBack, IconButton, SeekBar, togglePlay, ToolButton, ToolRow, Txt, VolumeBar } from '@/ui';

import { OnPage } from './onPage';
import { SleepSheet } from './SleepSheet';
import { SubtitlesSheet } from './subtitles/SubtitlesSheet';
import { activeCaption } from './subtitles/tracks';

// ---------------------------------------------------------------- what can be used now

/** Why a button cannot be used now, in words; null = it can. `seek`: needs something on the TV, and a TV that can. */
export function useBlocked(needs: 'connection' | 'seek' = 'connection'): string | null {
  const phase = useCast((s) => s.phase);
  const onTv = useCast((s) => s.status === 'playing' || s.status === 'paused' || s.status === 'buffering' || s.status === 'loading');
  const canSeek = useCast((s) => s.tv?.capabilities.seek !== false);
  if (phase === 'reconnecting') return t('player:s12.reconnecting');
  if (phase === 'connecting') return t('tvButton.connecting');
  if (phase === 'disconnected') return t('player:s12.notConnected');
  if (needs === 'seek' && !canSeek) return t('player:s12.noSeek');
  // Nothing on the TV: the bar shows where it will go on.
  if (needs === 'seek' && !onTv) return '';
  return null;
}
export const blocked = (why: string | null) => ({ disabled: why !== null, why: why || undefined });

/** Bars have no "disabled" of their own. */
function Still({ when, children }: { when: boolean; children: ReactNode }) {
  return (
    <View pointerEvents={when ? 'none' : 'auto'} style={{ opacity: when ? 0.4 : 1 }} importantForAccessibility={when ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={when}>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------- film and music

export function MediaControls({ item }: { item: MediaItem }) {
  const connected = useCast((s) => s.phase === 'connected');
  const onTv = useBlocked('seek');
  const noSeek = useCast((s) => s.phase === 'connected' && s.tv?.capabilities.seek === false);
  // Loading: Play is dim, and so is everything that would move the picture.
  const loading = useCast((s) => playerView(s) === 'loading');
  const skipWhy = onTv ?? (loading ? t('player:s12.loading') : null);
  return (
    <View style={styles.controls}>
      <Title item={item} />
      <View style={styles.bars}>
        {/* A TV that cannot seek: the bar stays, locked, and says why when touched. */}
        <Still when={(onTv !== null || loading) && !noSeek}>
          <SeekBar />
        </Still>
        {noSeek ? (
          <Txt kind="caption" color="ink2">
            {t('player:s12.noSeek')}
          </Txt>
        ) : null}
      </View>
      <Transport modes />
      {/* Each under its neighbour of the row above: Previous and Next. */}
      <View style={styles.skips}>
        <View style={styles.skip}>
          <Button size="sm" kind="secondary" icon="undo" label={t('player:s12.back10')} onPress={() => cast().seekBy(-10_000)} {...blocked(skipWhy)} />
        </View>
        <View style={styles.skip}>
          <Button size="sm" kind="secondary" iconEnd="redo" label={t('player:s12.forward10')} onPress={() => cast().seekBy(10_000)} {...blocked(skipWhy)} />
        </View>
      </View>
      <Volume still={!connected} />
      <Tools item={item} />
      <Stop />
    </View>
  );
}

function Volume({ still }: { still: boolean }) {
  // Without a TV the bar stays, dim: nothing below it moves when the connection goes and comes back.
  const kind = useCast((s) => s.tv?.target.kind ?? 'cast');
  if (kind === 'airplay') {
    return (
      <Txt kind="caption" color="ink2" center style={styles.airplay}>
        {t('player:iphone.airplayVolume')}
      </Txt>
    );
  }
  return (
    <Still when={still}>
      <VolumeBar style={styles.volume} />
    </Still>
  );
}

// ---------------------------------------------------------------- shared

/** Name, where it is from, ♡; under it the small lines that matter for this file only. */
export function Title({ item }: { item: MediaItem }) {
  const ready = useCast((s) => (playerView(s) === 'ready' ? (s.tv?.name ?? '') : null));
  const sub = item.kind === 'audio' ? (item.artist ?? item.album ?? item.folder) : item.folder;
  const tracks = useCast((s) => (s.phase === 'connected' ? (s.profile?.audio.length ?? 0) : 0));
  const gif = item.mime === 'image/gif' || /\.gif$/i.test(item.name);
  return (
    <View style={styles.title}>
      <View style={styles.titleTexts}>
        {ready !== null ? (
          <Txt kind="label" color="accent">
            {t('player:s12.ready', { tv: ready })}
          </Txt>
        ) : null}
        <Txt kind="titleLg" lines={2}>
          {item.name}
        </Txt>
        {sub ? (
          <Txt kind="label" weight={500} color="ink2" lines={1}>
            {sub}
          </Txt>
        ) : null}
        {item.kind === 'video' && tracks > 1 ? (
          <Txt kind="caption" color="ink2">
            {t('player:s12.audioTracks', { count: tracks })}
          </Txt>
        ) : null}
        {gif ? (
          <Txt kind="caption" color="ink2">
            {t('library:item.animated')}
          </Txt>
        ) : null}
      </View>
      <Heart item={item} />
    </View>
  );
}

export function Heart({ item }: { item: MediaItem }) {
  const favorite = useLive(() => isFavorite(db, item.key), [item.key], ['favorites']);
  return <IconButton icon={favorite ? 'heartOn' : 'heart'} size={26} on={favorite} label={t(favorite ? 'menu.removeFavorite' : 'menu.favorite')} onPress={() => void toggleFavorite(db, item, Date.now())} testID="favorite" />;
}

/**
 * Previous · Play / Pause · Next. `modes`: films and music, with Shuffle and Repeat at the ends. Photos load every few seconds, and
 * Pause must not blink each time.
 */
export function Transport({ modes }: { modes?: boolean }) {
  const view = useCast(playerView);
  const pause = useCast(showsPause);
  const next = useCast(canGoNext);
  const shuffle = useCast((s) => s.queue.shuffle);
  const repeat = useCast((s) => s.queue.repeat);
  // Without a TV these still work: Play asks for one.
  const why = view === 'reconnecting' ? t('player:s12.reconnecting') : view === 'connecting' ? t('tvButton.connecting') : null;
  return (
    <View style={modes ? styles.transport : styles.three}>
      {modes ? <IconButton icon="shuffle" on={shuffle} label={t('player:s12.shuffle')} onPress={() => cast().setShuffle(!shuffle)} {...blocked(why)} /> : null}
      <IconButton icon="previous" size={28} box={56} label={t('player:s12.previous')} onPress={() => cast().previous()} {...blocked(why)} />
      <IconButton
        testID="play" icon={pause ? 'pause' : 'play'} size={34} box={76} bg="ink" color="onInk" label={t(pause ? 'player:s12.pause' : 'player:s12.play')} onPress={togglePlay}
        {...blocked(why ?? (view === 'loading' && modes ? t('player:s12.loading') : null))}
      />
      <IconButton icon="next" size={28} box={56} label={t('player:s12.next')} onPress={() => void cast().next()} {...(why ? blocked(why) : { disabled: !next })} />
      {modes ? (
        <IconButton icon={repeat === 'one' ? 'repeatOne' : 'repeat'} on={repeat !== 'off'} dot label={`${t('player:s12.repeat')}: ${t(`player:s12.repeatModes.${repeat}`)}`} onPress={() => cast().cycleRepeat()} {...blocked(why)} />
      ) : null}
    </View>
  );
}

function Tools({ item }: { item: MediaItem }) {
  const why = useBlocked();
  const left = useCast((s) => (s.sleep?.mode === 'minutes' ? s.sleep.minutesLeft : null));
  const atEnd = useCast((s) => s.sleep?.mode === 'endOfItem');
  const [sleep, setSleep] = useState(false);
  // A DLNA TV may say "none" after it refused one file: the way to another one stays.
  const captions = useCast((s) => item.kind === 'video' && !!s.tv && (s.tv.capabilities.subtitles !== 'none' || s.tv.target.kind === 'dlna'));
  const captioned = useCast((s) => activeCaption(s.caption, s.profile, []).on !== 'off');
  const [subtitles, setSubtitles] = useState(false);
  return (
    <ToolRow>
      <ToolButton icon="queue" label={t('player:s12.queue')} onPress={() => router.push('/queue')} {...blocked(why === t('player:s12.notConnected') ? null : why)} />
      {captions ? <ToolButton testID="subtitles" icon="subtitles" on={captioned} label={t('player:s12.subtitles')} onPress={() => setSubtitles(true)} {...blocked(why)} /> : null}
      <ToolButton
        testID="sleep" icon="moon" on={left !== null || atEnd} onPress={() => setSleep(true)} {...blocked(why)}
        label={left !== null ? t('player:s14.left', { minutes: left }) : atEnd ? t('player:s14.endOfItem') : t('player:s12.sleepTimer')}
      />
      <OnPage>
        <SleepSheet visible={sleep} onClose={() => setSleep(false)} />
        {captions ? <SubtitlesSheet visible={subtitles} item={item} onClose={() => setSubtitles(false)} /> : null}
      </OnPage>
    </ToolRow>
  );
}

/** Far from the big button, and it closes the player: there is nothing left to control. */
export function Stop() {
  const on = useCast((s) => s.phase !== 'disconnected');
  // Not connected: the place stays, empty, so nothing above it moves.
  return (
    <View style={styles.stop} pointerEvents={on ? 'auto' : 'none'} importantForAccessibility={on ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!on}>
      <View style={{ opacity: on ? 1 : 0 }}>
        <Button
          size="sm" kind="danger" icon="stop" label={t('player:s12.stop')} testID="stop"
          onPress={() => {
            void cast().stopCasting();
            goBack();
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: { width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center', gap: 6 },
  title: { flexDirection: 'row', alignItems: 'center', paddingLeft: 24, paddingRight: 14, gap: 8 },
  titleTexts: { flex: 1, minWidth: 0 },
  bars: { paddingHorizontal: 24 },
  transport: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  three: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 24 },
  skips: { flexDirection: 'row' },
  skip: { width: '50%', alignItems: 'center' },
  volume: { paddingLeft: 12, paddingRight: 20 },
  airplay: { paddingHorizontal: 24, paddingVertical: 8 },
  stop: { alignItems: 'center' },
});
