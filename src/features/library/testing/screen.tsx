/** What every test of a screen here needs: the real controller and database, the rules of SCREENS.md as checks. */
import { act } from 'react';
import { Animated } from 'react-native';

import { db } from '@/db';
import { noHost, noMedia, noMusic, noNetwork, noServer } from '@/startup/spares';
import { cast, initCast, systemClock, type CastSnapshot } from '@/state';
import { byLabel, draw, flat, nodesOf, textOf, type Node } from '@/ui/testing';

export const TV = { deviceId: 'd1', name: 'Living Room TV', target: {}, capabilities: { photo: true, video: true, audio: true, seek: true, volume: true, subtitles: 'none', rotateVideo: false } } as unknown as CastSnapshot['tv'];

export const startController = () =>
  initCast({ db, clock: systemClock, random: () => 0.5, providers: {}, server: noServer, host: noHost, media: noMedia, music: noMusic, network: noNetwork });
export const setCast = (p: Partial<CastSnapshot>) => act(async () => (cast() as unknown as { set(p: Partial<CastSnapshot>): void }).set(p));
export const noTv = () => setCast({ phase: 'disconnected', tv: null, status: 'idle', queue: { entries: [], index: 0, repeat: 'off', shuffle: false } });

/** Sheets open and close at once. Call it in `beforeEach`. */
export function quickSheets() {
  const still = { start: () => undefined, stop: () => undefined, reset: () => undefined };
  const now = ((value: Animated.Value, { toValue }: { toValue: number }) => ({
    ...still,
    start: (done?: (r: { finished: boolean }) => void) => {
      value.setValue(toValue);
      done?.({ finished: true });
    },
  })) as never;
  jest.spyOn(Animated, 'timing').mockImplementation(now);
  jest.spyOn(Animated, 'spring').mockImplementation(now);
  jest.spyOn(Animated, 'loop').mockImplementation((() => still) as never);
}

export const settle = (ms = 0) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
export const words = (all: Node[]) => all.filter((n) => n.type === 'Text' && !n.props.accessibilityElementsHidden).map(textOf);
export type Drawn = Awaited<ReturnType<typeof draw>>;
export async function hold(d: Drawn, label: string) {
  const n = byLabel(d.all(), label);
  if (!n) throw new Error(`no "${label}"`);
  await act(async () => {
    // A Pressable gets its long press from the responder system, after 500 ms.
    n.props.onResponderGrant({ persist: () => {}, nativeEvent: { touches: [], changedTouches: [], pageX: 1, pageY: 1 }, currentTarget: 1, dispatchConfig: {} });
    await new Promise((r) => setTimeout(r, 560));
    n.props.onResponderRelease?.({ persist: () => {}, nativeEvent: { touches: [], changedTouches: [], pageX: 1, pageY: 1 }, currentTarget: 1, dispatchConfig: {} });
  });
}

const pressable = (n: Node) => typeof n.props.onClick === 'function' && n.props.accessible !== false;
/** 48 dp to touch, a name for the screen reader, no button inside a button, no missing text. */
export function checkRules(all: Node[]) {
  const wrong = all.filter(pressable).flatMap((b) => {
    const name = b.props.accessibilityLabel as string | undefined;
    const s = flat(b.props.style);
    return [
      !name || /undefined|\{\{|^[a-z0-9]+[.:][a-z]/.test(name) ? `name: ${name}` : '',
      (s.height ?? s.minHeight) >= 48 ? '' : `low: ${name}`,
      nodesOf(b).slice(1).some(pressable) ? `inside: ${name}` : '',
    ].filter(Boolean);
  });
  expect(wrong).toEqual([]);
  expect(words(all).filter((w) => /undefined|\{\{|NaN|^[a-z0-9]+(\.[a-zA-Z0-9]+)+$|^[a-z]+:[a-z]/.test(w))).toEqual([]);
}
/** Window × text size of SCREENS.md: phone, small phone, tablet on its side, 100 % and 200 %. */
export const WINDOWS = [
  { width: 411, height: 780, fontScale: 1 },
  { width: 411, height: 780, fontScale: 2 },
  { width: 320, height: 640, fontScale: 1 },
  { width: 320, height: 640, fontScale: 2 },
  { width: 1280, height: 800, fontScale: 1 },
];
