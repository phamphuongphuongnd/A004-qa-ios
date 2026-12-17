/** Zoom of a photo in S-19, as numbers: how far in, and how far the picture is moved from the middle. */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export const FIT: Zoom = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 6;
/** Double tap. */
export const CLOSER = 2.5;

/** The picture as drawn at scale 1: whole, inside the screen. Unknown size = the screen itself. */
export function fitted(screen: Size, photo: Partial<Size>): Size {
  if (!photo.width || !photo.height) return screen;
  const k = Math.min(screen.width / photo.width, screen.height / photo.height);
  return { width: photo.width * k, height: photo.height * k };
}

/** No empty edge where there is picture left; a picture smaller than the screen stays in the middle. */
export function within(z: Zoom, screen: Size, picture: Size): Zoom {
  const scale = Math.max(1, Math.min(MAX_SCALE, z.scale));
  const room = (side: 'width' | 'height') => Math.max(0, (picture[side] * scale - screen[side]) / 2);
  const hold = (v: number, most: number) => Math.max(-most, Math.min(most, v)) + 0; // no -0
  return { scale, x: hold(z.x, room('width')), y: hold(z.y, room('height')) };
}

/** Zooms around a point of the screen: what is under the fingers stays there. */
export function zoomAt(z: Zoom, scale: number, at: { x: number; y: number }, screen: Size): Zoom {
  const k = scale / z.scale;
  const fx = at.x - screen.width / 2;
  const fy = at.y - screen.height / 2;
  return { scale, x: fx - (fx - z.x) * k, y: fy - (fy - z.y) * k };
}
