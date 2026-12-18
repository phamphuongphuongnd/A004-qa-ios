/** One photo of S-19: pinch or double tap to come closer, drag while it is close, one tap for the buttons. */
import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';

import type { MediaItem } from '@/media/types';
import { smallPlaceholder } from '@/sources/thumbs';

import { CLOSER, FIT, fitted, within, zoomAt, type Size, type Zoom } from './zoom';

export interface ZoomPhotoProps {
  item: MediaItem;
  uri: string;
  size: Size;
  /** Only the one on screen is drawn in full detail. */
  front: boolean;
  onTap: () => void;
  /** The pager must not turn the page while the finger moves the picture. */
  onZoomed: (zoomed: boolean) => void;
  onLoad: () => void;
  onError: () => void;
}

/** A finger that moved further than this (dp) is turning the page or dragging, not tapping. */
const TAP_MOVE = 12;

/** Full detail up to here: 24 megapixels are ~100 MB of memory. */
const SHARP_MAX = 24_000_000;

export function ZoomPhoto({ item, uri, size, front, onTap, onZoomed, onLoad, onError }: ZoomPhotoProps) {
  const [look] = useState(() => ({ scale: new Animated.Value(1), x: new Animated.Value(0), y: new Animated.Value(0) }));
  const zoom = useRef<Zoom>(FIT);
  const start = useRef<Zoom>(FIT);
  const [zoomed, setZoomed] = useState(false);
  const [photo, setPhoto] = useState<Partial<Size>>({ width: item.width, height: item.height });

  const put = (next: Zoom, smooth = false) => {
    zoom.current = next;
    for (const k of ['scale', 'x', 'y'] as const) {
      if (smooth) Animated.timing(look[k], { toValue: next[k], duration: 180, useNativeDriver: true }).start();
      else look[k].setValue(next[k]);
    }
  };
  const settle = (next: Zoom) => {
    const z = within(next.scale < 1.05 ? FIT : next, size, fitted(size, photo));
    put(z, true);
    const is = z.scale > 1;
    if (is === zoomed) return;
    setZoomed(is);
    onZoomed(is);
  };

  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => void (start.current = zoom.current),
    onUpdate: (e) => put(zoomAt(start.current, Math.max(0.7, start.current.scale * e.scale), { x: e.focalX, y: e.focalY }, size)),
    onDeactivate: () => settle(zoom.current),
  });
  const pan = usePanGesture({
    runOnJS: true,
    enabled: zoomed,
    maxPointers: 1,
    onActivate: () => void (start.current = zoom.current),
    onUpdate: (e) => put(within({ ...zoom.current, x: start.current.x + e.translationX, y: start.current.y + e.translationY }, size, fitted(size, photo))),
  });
  const twice = useTapGesture({ runOnJS: true, numberOfTaps: 2, maxDelay: 250, maxDistance: TAP_MOVE, onActivate: (e) => settle(zoomed ? FIT : zoomAt(FIT, CLOSER, { x: e.x, y: e.y }, size)) });
  const once = useTapGesture({ runOnJS: true, maxDistance: TAP_MOVE, onActivate: onTap });
  const gesture = useSimultaneousGestures(pinch, pan, useExclusiveGestures(twice, once));

  const pixels = (photo.width ?? 0) * (photo.height ?? 0);
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={[size, styles.clip]}>
        <Animated.View style={[styles.fill, { transform: [{ translateX: look.x }, { translateY: look.y }, { scale: look.scale }] }]}>
          <Image
            source={{ uri }}
            // The system's small picture shows at once while the photo itself is read (P-02); never a big one (Q1-03).
            placeholder={smallPlaceholder(item.thumbUri) ?? smallPlaceholder(uri)}
            placeholderContentFit="contain"
            contentFit="contain"
            allowDownscaling={!(front && zoomed && pixels > 0 && pixels <= SHARP_MAX)}
            accessible={false}
            onLoad={(e) => {
              setPhoto({ width: e.source.width, height: e.source.height });
              onLoad();
            }}
            onError={onError}
            style={styles.fill}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ fill: { width: '100%', height: '100%' }, clip: { overflow: 'hidden' } });
