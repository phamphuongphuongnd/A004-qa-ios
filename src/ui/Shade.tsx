import { StyleSheet, View } from 'react-native';

import { withOpacity } from './tokens';

/** Stops from clear to dark: `[where 0…1, how dark 0…1]`. */
export type ShadeStops = readonly (readonly [number, number])[];

/** The CSS of a top-to-bottom shade. Pure, so the test can read it. */
export const shadeCss = (color: string, stops: ShadeStops): string =>
  `linear-gradient(to bottom, ${stops.map(([at, dark]) => `${withOpacity(color, dark)} ${Math.round(at * 100)}%`).join(', ')})`;

/**
 * A shade over a picture, so that words can be read on it. The system draws it as a background of the view: it always
 * covers the whole view, whenever the view gets its size. (It was an SVG with `width="100%"` before; at the first
 * drawing Android sometimes painted it over a part of the picture only: a dark block in the corner, S-03.)
 */
export function Shade({ color, stops }: { color: string; stops: ShadeStops }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundImage: shadeCss(color, stops) }]} />;
}
