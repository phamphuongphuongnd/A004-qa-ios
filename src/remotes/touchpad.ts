/**
 * Touchpad of S-23 (product.md §3.11): a swipe is an arrow key in its direction, a swipe that stays down repeats it, a tap
 * is OK. Pure: give it the finger, do what it answers (`press` → manager.press, `hold` → holdStart, `release` → holdEnd).
 * Distances in dp.
 */
import type { RemoteKey } from './types';

export type Finger = { type: 'down' | 'move' | 'up'; x: number; y: number; at: number } | { type: 'cancel' };
export type TouchpadAction = { type: 'press'; key: 'ok' } | { type: 'hold'; key: Arrow } | { type: 'release' };
type Arrow = Extract<RemoteKey, 'up' | 'down' | 'left' | 'right'>;

export interface TouchpadState {
  /** Where the finger came down, or where the current direction began. null = no finger. */
  from: { x: number; y: number; at: number } | null;
  /** The farthest point in the current direction: turning back is measured from there. */
  far: { x: number; y: number } | null;
  key: Arrow | null;
  /** The finger has been somewhere else than its first point: no tap any more. */
  moved: boolean;
}
export const TOUCHPAD_IDLE: TouchpadState = { from: null, far: null, key: null, moved: false };

/** A finger that lies still trembles by less than this. */
export const TAP_SLOP = 12;
export const TAP_MAX_MS = 600;
/** Short enough for a flick of the thumb. */
export const SWIPE_MIN = 28;

const NOTHING: TouchpadAction[] = [];

export function touchpad(s: TouchpadState, f: Finger): { state: TouchpadState; actions: TouchpadAction[] } {
  if (f.type === 'down') {
    // A second finger, or an "up" that got lost: start over.
    const point = { x: f.x, y: f.y };
    return { state: { from: { ...point, at: f.at }, far: point, key: null, moved: false }, actions: s.key ? [{ type: 'release' }] : NOTHING };
  }
  if (!s.from || !s.far) return { state: TOUCHPAD_IDLE, actions: NOTHING };
  if (f.type === 'cancel') return { state: TOUCHPAD_IDLE, actions: s.key ? [{ type: 'release' }] : NOTHING };

  const dx = f.x - s.far.x;
  const dy = f.y - s.far.y;
  if (f.type === 'up') {
    if (s.key) return { state: TOUCHPAD_IDLE, actions: [{ type: 'release' }] };
    const tap = !s.moved && Math.hypot(dx, dy) <= TAP_SLOP && f.at - s.from.at <= TAP_MAX_MS;
    if (tap) return { state: TOUCHPAD_IDLE, actions: [{ type: 'press', key: 'ok' }] };
    // So quick that no "move" came in between.
    const late = arrow(dx, dy);
    return { state: TOUCHPAD_IDLE, actions: late ? [{ type: 'hold', key: late }, { type: 'release' }] : NOTHING };
  }

  const moved = s.moved || Math.hypot(dx, dy) > TAP_SLOP;
  const key = arrow(dx, dy);
  if (s.key && (key === s.key || ahead(s.key, dx, dy))) {
    // Further the same way: it keeps repeating; only the turning point moves along. Sideways it follows no faster than
    // the finger goes ahead, so a slanted swipe stays one direction and a slow corner is still a turn.
    const follow = (side: number, way: number) => Math.max(-Math.abs(way), Math.min(Math.abs(way), side));
    const level = s.key === 'left' || s.key === 'right';
    const far = level ? { x: f.x, y: s.far.y + follow(dy, dx) } : { x: s.far.x + follow(dx, dy), y: f.y };
    return { state: { ...s, far }, actions: NOTHING };
  }
  if (!key) return { state: moved === s.moved ? s : { ...s, moved }, actions: NOTHING };
  const hold: TouchpadAction = { type: 'hold', key };
  return { state: { ...s, far: { x: f.x, y: f.y }, key, moved: true }, actions: s.key ? [{ type: 'release' }, hold] : [hold] };
}

function arrow(dx: number, dy: number): Arrow | null {
  const [w, h] = [Math.abs(dx), Math.abs(dy)];
  if (Math.max(w, h) < SWIPE_MIN) return null;
  if (w > h) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}
/** Any step the same way, however small, moves the turning point: a slow finger must not seem to turn. */
function ahead(key: Arrow, dx: number, dy: number): boolean {
  if (key === 'right') return dx > 0 && Math.abs(dy) < SWIPE_MIN;
  if (key === 'left') return dx < 0 && Math.abs(dy) < SWIPE_MIN;
  if (key === 'down') return dy > 0 && Math.abs(dx) < SWIPE_MIN;
  return dy < 0 && Math.abs(dx) < SWIPE_MIN;
}
