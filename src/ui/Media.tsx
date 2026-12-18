/**
 * Pictures of media (product.md §5.0 "Thẻ lưới", "Hàng danh sách"). `memo`: give them stable handlers that take the item, and
 * a grid of thousands scrolls well.
 */
import { Image } from 'expo-image';
import { memo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem, MediaKind } from '@/media/types';
import { smallPicture } from '@/sources/thumbs';

import { formatClock, subtitleOf } from './format';
import { Icon, Spinner, type IconName } from './Icon';
import { MoreButton, Row, type RowProps } from './Rows';
import { spokenItem, type MediaFlags } from './say';
import { useColors } from './theme';
import { RADIUS } from './tokens';
import { Txt } from './Txt';

export const kindIcon = (kind: MediaKind): IconName => (kind === 'video' ? 'film' : kind === 'audio' ? 'music' : 'image');

/** How far a film was watched, at the bottom edge of its picture. */
function Watched({ part }: { part: number }) {
  const c = useColors();
  return (
    <View style={[styles.watched, { backgroundColor: c.photoTrack }]}>
      <View style={[styles.watchedPart, { width: `${Math.min(100, part * 100)}%`, backgroundColor: c.onPhoto }]} />
    </View>
  );
}

/**
 * Addresses of pictures that would not load. MediaStore gives an album-art address for every song, cover or not, so a
 * picture that fails is told apart from one that is missing: the caller draws the icon of the kind instead of a bare box.
 */
function useBroken(): [(uri: string | undefined) => boolean, (uri: string) => () => void] {
  const [broken, setBroken] = useState<readonly string[]>([]);
  return [(uri) => !!uri && broken.includes(uri), (uri) => () => setBroken((b) => (b.includes(uri) ? b : [...b, uri]))];
}

/** The app reads the file before it casts it (`snapshot.checking`): a spinner over the picture. */
function Busy({ small }: { small?: boolean }) {
  const c = useColors();
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: c.photoShade }]}>
      <Spinner size={small ? 20 : 28} color="onPhoto" />
    </View>
  );
}

interface ThumbProps {
  item: Pick<MediaItem, 'key' | 'kind' | 'thumbUri'>;
  busy?: boolean;
  size?: number;
  width?: number;
  progress?: number;
}
/** Small picture of an item, or the icon of its kind. 48 square in lists, 72 × 48 for films on the network, 56 in sheets. */
export const Thumb = memo(function Thumb({ item, size = 48, width = size, progress, busy }: ThumbProps) {
  const [isBroken, fails] = useBroken();
  const small = smallPicture(item.thumbUri);
  const picture = small && !isBroken(small) ? small : null;
  return (
    <View style={[styles.center, styles.clip, { width, height: size, borderRadius: RADIUS.thumb, backgroundColor: useColors().surface2 }]}>
      {picture ? <Image source={{ uri: picture }} recyclingKey={item.key} onError={fails(picture)} contentFit="cover" accessible={false} style={styles.fill} /> : <Icon name={kindIcon(item.kind)} size={Math.min(28, size / 2)} color="ink2" />}
      {progress ? <Watched part={progress} /> : null}
      {busy ? <Busy small /> : null}
    </View>
  );
});

export interface TileProps extends MediaFlags {
  item: MediaItem;
  /** From `cellWidth()`. Tiles are square. */
  width: number;
  onPress: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
  /** While choosing several: true / false. Left out = not choosing. */
  selected?: boolean;
  /** 0…1 of a film that was left half-way. */
  progress?: number;
  /** Being read before it is cast: spinner over the picture. */
  busy?: boolean;
  /** 12 in the search results (S-06), 0 in grids. */
  radius?: number;
}

/** One picture of a grid (S-02, S-03, S-06, S-20). */
export const MediaTile = memo(function MediaTile({ item, width, onPress, onLongPress, selected, favorite, warn, playing, progress, busy, radius = 0 }: TileProps) {
  const c = useColors();
  const [isBroken, fails] = useBroken();
  const small = smallPicture(item.thumbUri);
  const picture = small && !isBroken(small) ? small : null;
  const choosing = selected !== undefined;
  return (
    <Pressable
      accessibilityRole={choosing ? 'checkbox' : 'imagebutton'}
      accessibilityLabel={spokenItem(item, { favorite, warn, playing })}
      accessibilityState={choosing ? { checked: selected } : undefined}
      onPress={() => onPress(item)}
      onLongPress={onLongPress && (() => onLongPress(item))}
      style={({ pressed }) => [styles.center, styles.clip, { width, height: width, borderRadius: radius, backgroundColor: c.surface3, opacity: pressed ? 0.75 : 1 }]}
    >
      <View style={[styles.center, styles.clip, selected ? styles.picked : styles.fill]}>
        {picture ? <Image source={{ uri: picture }} recyclingKey={item.key} onError={fails(picture)} contentFit="cover" accessible={false} style={styles.fill} /> : <Icon name={kindIcon(item.kind)} size={28} color="ink2" />}
      </View>
      {playing ? <View style={[StyleSheet.absoluteFill, styles.frame, { borderColor: c.tickOnPhoto, borderRadius: radius }]} /> : null}
      {choosing ? (
        <View style={[styles.corner, styles.tick, { borderColor: c.onPhoto, backgroundColor: selected ? c.tickOnPhoto : c.photoShade }]}>{selected ? <Icon name="check" size={14} color="onPhoto" width={3} /> : null}</View>
      ) : playing ? (
        <View style={[styles.corner, { backgroundColor: c.tickOnPhoto }]}>
          <Icon name="wave" size={15} color="onPhoto" width={2} />
        </View>
      ) : null}
      {warn ? (
        <View style={[styles.warn, { backgroundColor: c.warnOnPhoto }]}>
          <Txt allowFontScaling={false} kind="caption" weight={700} color="onWarnOnPhoto">
            !
          </Txt>
        </View>
      ) : null}
      {favorite ? (
        <View style={styles.heart}>
          <Icon name="heartOn" size={16} color="onPhoto" />
        </View>
      ) : null}
      {item.kind === 'video' && item.durationMs ? (
        <Txt kind="micro" nums color={picture ? 'onPhoto' : 'ink'} maxFontSizeMultiplier={1.5} style={[styles.length, picture ? styles.onPhoto : null]}>
          {formatClock(item.durationMs)}
        </Txt>
      ) : null}
      {progress ? <Watched part={progress} /> : null}
      {busy ? <Busy /> : null}
    </Pressable>
  );
});

export interface MediaRowProps extends MediaFlags {
  item: MediaItem;
  /** Replaces "artist · length", and says why a row is `dim`: "File not found", "Server offline". */
  sub?: string;
  onPress: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
  onMore?: (item: MediaItem) => void;
  /** Cannot be played. A protected track is dim by itself. */
  dim?: boolean;
  progress?: number;
  /** 72 × 48 picture (S-08). */
  wide?: boolean;
  /** Being read before it is cast. */
  busy?: boolean;
  /** S-06: the name with the found words bold (`boldParts`). */
  titleParts?: RowProps['titleParts'];
}
/** Song, film or photo in a list (S-04, S-06, S-08, S-13, S-20, S-21). */
export const MediaRow = memo(function MediaRow({ item, sub, onPress, onLongPress, onMore, favorite, warn, playing, dim, progress, wide, busy, titleParts }: MediaRowProps) {
  return (
    <Row
      lead={<Thumb item={item} width={wide ? 72 : 48} progress={progress} busy={busy} />}
      title={item.name}
      titleParts={titleParts}
      sub={sub ?? (item.locked ? t('item.protectedTrack') : subtitleOf(item))}
      active={playing}
      dim={dim || item.locked}
      a11yExtra={[playing && t('a11y.playingNow'), favorite && t('menu.favorite'), warn && t('a11y.mayNotPlay')].filter(Boolean).join(', ')}
      onPress={() => onPress(item)}
      onLongPress={onLongPress && (() => onLongPress(item))}
      right={
        warn || onMore ? (
          <>
            {warn ? <Icon name="warn" size={20} color="warning" /> : null}
            {onMore ? <MoreButton name={item.name} onPress={() => onMore(item)} /> : null}
          </>
        ) : undefined
      }
    />
  );
});

/** Cover of an album or playlist: four pictures, one, or an icon. `round` = an artist. */
export function Cover({ uris, width, icon = 'image', radius = RADIUS.card, round }: { uris: readonly (string | undefined)[]; width: number; icon?: IconName; radius?: number; round?: boolean }) {
  const c = useColors();
  const [isBroken, fails] = useBroken();
  const have = uris.map(smallPicture).filter((u): u is string => !!u && !isBroken(u)).slice(0, 4);
  const shown = have.length < 4 ? have.slice(0, 1) : have;
  const quarter = { width: (width - 2) / 2, height: (width - 2) / 2 };
  return (
    <View style={[styles.cover, { width, height: width, borderRadius: round ? width / 2 : radius, backgroundColor: shown.length === 4 ? c.bg : c.surface2 }]}>
      {shown.map((uri, i) => (
        <Image key={i} source={{ uri }} onError={fails(uri)} contentFit="cover" accessible={false} style={shown.length === 1 ? styles.fill : quarter} />
      ))}
      {shown.length ? null : (
        <View style={[styles.fill, styles.center]}>
          <Icon name={icon} size={width / 2.6} color="ink2" width={1.5} />
        </View>
      )}
    </View>
  );
}

interface CoverCardProps {
  title: string;
  sub: string;
  uris: readonly (string | undefined)[];
  width: number;
  icon?: IconName;
  onPress: () => void;
  onLongPress?: () => void;
}
/** Album, folder or playlist in a grid: cover, name, "148 photos". Width: `cellWidth(width - 32, cardColumns(…), 12)`. */
export const CoverCard = memo(function CoverCard({ title, sub, uris, width, icon, onPress, onLongPress }: CoverCardProps) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${sub}`} onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [{ width, minHeight: width, opacity: pressed ? 0.75 : 1 }]}>
      <Cover uris={uris} width={width} icon={icon} />
      <View style={styles.cardTexts}>
        <Txt weight={600} lines={2}>
          {title}
        </Txt>
        <Txt kind="caption" color="ink2">
          {sub}
        </Txt>
      </View>
    </Pressable>
  );
});

/** "New playlist" as the first card of the grid (S-20). */
export function NewCard({ label, width, onPress }: { label: string; width: number; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.center, styles.newCard, { width, minHeight: width, borderColor: c.control, opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.center, styles.newDisc, { backgroundColor: c.accentSoft }]}>
        <Icon name="plus" color="accent" />
      </View>
      <Txt kind="label" color="accent" center>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  center: { alignItems: 'center', justifyContent: 'center' },
  clip: { overflow: 'hidden' },
  picked: { width: '86%', height: '86%', borderRadius: RADIUS.thumb },
  frame: { borderWidth: 3 },
  corner: { position: 'absolute', right: 6, top: 6, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  tick: { borderWidth: 2, boxShadow: '0 0 0 1px rgba(0,0,0,0.2)' },
  warn: { position: 'absolute', left: 6, top: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.25)' },
  heart: { position: 'absolute', left: 6, bottom: 6 },
  length: { position: 'absolute', right: 6, bottom: 5 },
  onPhoto: { textShadowColor: 'rgba(0,0,0,0.8)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  watched: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3 },
  watchedPart: { height: 3 },
  cover: { overflow: 'hidden', flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
  cardTexts: { paddingHorizontal: 2, paddingTop: 8 },
  newCard: { alignSelf: 'flex-start', borderWidth: 2, borderStyle: 'dashed', borderRadius: RADIUS.card, gap: 8, padding: 8 },
  newDisc: { width: 44, height: 44, borderRadius: 22 },
});
