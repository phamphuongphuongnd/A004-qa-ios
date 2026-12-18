/** S-19 "View on phone": a photo, film or song before it goes to the TV. Black, the list it came from to swipe through. */
import { useEvent, useEventListener } from 'expo';
import { useIsFocused } from 'expo-router';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';
import { smallPicture } from '@/sources/thumbs';
import { Button, Cover, Empty, goBack, Icon, IconButton, Note, Spinner, Stage, Txt, useColors, useLayoutInfo } from '@/ui';
import { useSeekBarOf } from '@/ui/player';
import { SeekBarView } from '@/ui/Slider';
import { spokenItem } from '@/ui/say';
import { useToastFloorOf } from '@/ui/toasts';

import { useItemSheets } from './itemSheets';
import { phoneSource } from './phoneSource';
import { usePreview, type PreviewTrouble } from './usePreview';
import type { Size } from './zoom';
import { ZoomPhoto } from './ZoomPhoto';

export function Viewer() {
  return (
    <Stage plain>
      <Inside />
    </Stage>
  );
}

function Inside() {
  const p = usePreview();
  const { item } = p;
  // The system closed the app and opened it again on this page: what was tapped is gone.
  useEffect(() => {
    if (!item) goBack();
  }, [item]);
  return item ? <Pages p={p} item={item} /> : null;
}

function Pages({ p, item }: { p: ReturnType<typeof usePreview>; item: MediaItem }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const window = useLayoutInfo();
  const [size, setSize] = useState<Size>({ width: window.width, height: window.height });
  const [bars, setBars] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [foot, setFoot] = useState(0);
  const front = useIsFocused();
  /** Where each film or song was left, to go on there when the page is in front again. */
  const places = useRef(new Map<string, number>());
  useToastFloorOf(bars ? foot : insets.bottom);

  const cast = () => {
    // Without a TV S-10 opens over this page, and goes to S-12 by itself.
    if (p.cast() === 'started') router.replace('/player');
  };
  const sheets = useItemSheets({ onCast: cast, onView: null });
  const shown = bars || item.kind !== 'photo';
  const page = (of: MediaItem, index: number) => {
    const on = index === p.index;
    const trouble = p.troubleOf(of);
    // Music and films stay clear of the bars, photos lie under them.
    const inner = { paddingTop: insets.top + 56, paddingBottom: foot || insets.bottom + 80 };
    return (
      <View accessible={of.kind === 'photo' && !trouble} accessibilityLabel={spokenItem(of)} style={[size, styles.center]}>
        {trouble ? (
          <View style={[size, inner]}>
            <Trouble why={trouble} item={of} onRetry={() => p.retry(of)} />
          </View>
        ) : // Only the page on screen and its neighbours load; films and songs only on screen.
        Math.abs(index - p.index) > 1 || (!on && of.kind !== 'photo') ? null : (
          <Loaded item={of} onFail={() => void p.failed(of)}>
            {(uri, ready) =>
              of.kind === 'photo' ? (
                <ZoomPhoto item={of} uri={uri} size={size} front={on} onTap={() => setBars((was) => !was)} onZoomed={setZoomed} onLoad={ready} onError={() => void p.failed(of)} />
              ) : front ? (
                // Only while this page is in front: every player of expo-video has a media session of its own, and Android
                // gives the keys of a Bluetooth headset to the one that is paused while the phone plays no sound. Casting
                // from here left one behind, and Play / Pause of the headset no longer reached the TV (A13, 18/12).
                <Playing item={of} uri={uri} startMs={places.current.get(of.key)} onPlace={(ms) => places.current.set(of.key, ms)} style={[size, inner]} onReady={ready} onFail={() => void p.failed(of)} />
              ) : null
            }
          </Loaded>
        )}
      </View>
    );
  };

  return (
    <View testID="viewer" style={styles.fill} onLayout={(e: LayoutChangeEvent) => setSize({ width: Math.round(e.nativeEvent.layout.width), height: Math.round(e.nativeEvent.layout.height) })}>
      <FlatList
        // Turned or resized: the same item, at the new width.
        key={size.width}
        data={p.items}
        horizontal
        pagingEnabled
        scrollEnabled={!zoomed}
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={p.index}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        windowSize={3}
        getItemLayout={(_, index) => ({ length: size.width, offset: size.width * index, index })}
        keyExtractor={(i) => i.key}
        extraData={[p.index, p.troubleOf, size, foot, front]}
        renderItem={({ item: of, index }) => page(of, index)}
        onMomentumScrollEnd={(e) => {
          setZoomed(false);
          p.show(Math.round(e.nativeEvent.contentOffset.x / size.width));
        }}
      />
      {shown ? (
        <>
          <View style={[styles.top, { backgroundColor: c.black, paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
            <IconButton icon="back" label={t('actions.back')} onPress={goBack} testID="back" />
            <View style={styles.fill}>
              {item.kind === 'video' ? (
                <Txt kind="title" lines={1}>
                  {item.name}
                </Txt>
              ) : null}
            </View>
            <IconButton icon={p.liked ? 'heartOn' : 'heart'} on={p.liked} label={t(p.liked ? 'menu.removeFavorite' : 'menu.favorite')} onPress={p.like} />
            <IconButton icon="moreV" label={t('a11y.moreFor', { name: item.name })} onPress={() => sheets.menu(item)} />
          </View>
          <View onLayout={(e) => setFoot(Math.round(e.nativeEvent.layout.height))} style={[styles.bottom, { backgroundColor: c.black, paddingBottom: insets.bottom + 8 }]}>
            <Button full icon="tv" label={p.tvName ? t('player:s19.castTo', { tv: p.tvName }) : t('actions.cast')} onPress={cast} style={styles.narrow} />
          </View>
        </>
      ) : null}
      {sheets.element}
    </View>
  );
}

/** Finds an address the phone can open, then draws. The small picture, blurred, and a spinner until something can be seen. */
function Loaded({ item, onFail, children }: { item: MediaItem; onFail: () => void; children: (uri: string, ready: () => void) => ReactNode }) {
  const [uri, setUri] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  });
  useEffect(() => {
    const abort = new AbortController();
    let release = () => {};
    phoneSource(item, abort.signal).then(
      (s) => {
        if (abort.signal.aborted) return s.release();
        release = s.release;
        setUri(s.uri);
      },
      () => abort.signal.aborted || fail.current(),
    );
    return () => {
      abort.abort();
      release();
    };
  }, [item]);
  return (
    <>
      {uri ? children(uri, () => setReady(true)) : null}
      {ready ? null : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}>
          {item.thumbUri && item.kind !== 'audio' ? <Image source={{ uri: smallPicture(item.thumbUri) }} blurRadius={16} contentFit="contain" accessible={false} style={[StyleSheet.absoluteFill, styles.faint]} /> : null}
          <Spinner size={32} color="onPhoto" label={t('a11y.loading')} />
        </View>
      )}
    </>
  );
}

/** A film with Play in its middle, or a song with its cover. Nothing starts by itself. */
function Playing({ item, uri, startMs, onPlace, style, onReady, onFail }: { item: MediaItem; uri: string; startMs?: number; onPlace: (ms: number) => void; style: object; onReady: () => void; onFail: () => void }) {
  const c = useColors();
  const { height } = useLayoutInfo();
  const player = useVideoPlayer(uri, (made) => {
    made.timeUpdateEventInterval = 0.5;
    if (startMs) made.currentTime = startMs / 1000;
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => onPlace(currentTime * 1000));
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const tell = useRef({ onReady, onFail });
  useEffect(() => {
    tell.current = { onReady, onFail };
  });
  useEffect(() => {
    if (status === 'readyToPlay') tell.current.onReady();
    if (status === 'error') tell.current.onFail();
  }, [status]);
  const toggle = () => {
    if (isPlaying) return player.pause();
    // At its end it starts over.
    if (player.duration && player.currentTime >= player.duration - 0.25) jump(player, 0);
    player.play();
  };
  const music = item.kind === 'audio';
  const playWord = t(isPlaying ? 'player:s12.pause' : 'player:s12.play');
  return (
    <View style={[style, styles.playing]}>
      {music ? (
        <View style={styles.song}>
          <Cover uris={[item.thumbUri]} icon="music" width={Math.max(96, Math.min(280, height * 0.36))} />
          <Txt kind="titleLg" center lines={3}>
            {item.name}
          </Txt>
          {item.artist ? (
            <Txt color="ink2" center>
              {item.artist}
            </Txt>
          ) : null}
        </View>
      ) : (
        <View style={styles.fill}>
          <VideoView player={player} nativeControls={false} contentFit="contain" surfaceType="textureView" style={StyleSheet.absoluteFill} />
          {status === 'readyToPlay' || isPlaying ? (
            // The whole picture is the button: while it plays nothing lies on it.
            <Pressable accessibilityRole="button" accessibilityLabel={playWord} onPress={toggle} style={[StyleSheet.absoluteFill, styles.center, styles.tall]}>
              {isPlaying ? null : (
                <View style={[styles.center, styles.disc, { backgroundColor: c.ink }]}>
                  <Icon name="play" size={34} color="onInk" />
                </View>
              )}
            </Pressable>
          ) : null}
        </View>
      )}
      <View style={styles.seek}>
        <Seek player={player} length={item.durationMs} />
      </View>
      {music ? <IconButton icon={isPlaying ? 'pause' : 'play'} size={34} box={76} bg="ink" color="onInk" label={playWord} onPress={toggle} /> : null}
    </View>
  );
}

const jump = (player: ReturnType<typeof useVideoPlayer>, ms: number) => void (player.currentTime = ms / 1000);

/** Alone, because it is drawn twice a second. */
function Seek({ player, length }: { player: ReturnType<typeof useVideoPlayer>; length: number | undefined }) {
  const time = useEvent(player, 'timeUpdate', null);
  const durationMs = player.duration > 0 ? player.duration * 1000 : length;
  return (
    <SeekBarView
      {...useSeekBarOf({
        positionMs: (time?.currentTime ?? player.currentTime) * 1000,
        durationMs,
        onSeek: (ms) => jump(player, ms),
        knob: 14,
      })}
    />
  );
}

function Trouble({ why, item, onRetry }: { why: PreviewTrouble; item: MediaItem; onRetry: () => void }) {
  if (why === 'format') {
    return (
      <View style={[styles.fill, styles.center]}>
        <Note icon="info" text={t('player:s19.cantPreview')} style={styles.narrow} />
      </View>
    );
  }
  if (why === 'E-08') return <Empty icon="fileX" tone="error" title={t('player:problem.missing.title')} body={t('player:problem.missing.body')} />;
  const server = item.folder?.split(' › ')[0]?.trim();
  return (
    <Empty icon="server" tone="error" title={server ? t('library:s08.offlineTitle', { name: server }) : t('item.serverOffline')} body={t('library:s08.offlineBody')}>
      <Button full kind="secondary" label={t('actions.tryAgain')} onPress={onRetry} />
    </Empty>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  faint: { opacity: 0.5 },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 4 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, alignItems: 'center' },
  narrow: { width: '100%', maxWidth: 640 },
  disc: { width: 76, height: 76, borderRadius: 38 },
  tall: { minHeight: 48 },
  playing: { alignItems: 'center', gap: 12 },
  song: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 },
  seek: { width: '100%', maxWidth: 640, paddingHorizontal: 24 },
});
