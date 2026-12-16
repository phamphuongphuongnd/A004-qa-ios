/** What follows the TV, with the real controller and the plainest look: what it says, what a tap does, what is drawn again. */
import { act, useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';

import { makeTestDb } from '@/db/testing/testDb';
import type { MediaItem } from '@/media/types';
import { createQueue } from '@/queue/queue';
import { noHost, noMedia, noMusic, noNetwork, noServer } from '@/startup/spares';
import { cast, initCast, systemClock, type CastSnapshot } from '@/state';

import { useCastNotices, miniLine, useMiniPlayer, useProgress, usePullUp, useSeekBar, useTvButton } from '../player';
import { useSlider, type SliderOptions } from '../useSlider';
import { byId, byLabel, draw, tap, textOf } from '../testing';
import { hideToast, toasts } from '../toasts';
import { closeTvPicker, useTvPickerOpen } from '../tvPicker';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({}));
jest.mock('@/services/router', () => ({ router: { push: (to: string) => mockPush(to) } }));

const film = (name: string): MediaItem => ({ key: name, kind: 'video', source: 'files', uri: `file:///${name}`, name, durationMs: 600_000 });
const tv = (seek = true) => ({ deviceId: 'd1', name: 'Living Room TV', target: {}, capabilities: { photo: true, video: true, audio: true, seek, volume: true, subtitles: 'none', rotateVideo: false } }) as unknown as CastSnapshot['tv'];
/** Puts the controller into a state without a TV. */
type Inside = { set(p: Partial<CastSnapshot>): void; setProgress(at: number, length: number | undefined, running: boolean): void };
const inside = () => cast() as unknown as Inside;
const set = (p: Partial<CastSnapshot>) => act(async () => inside().set(p));

beforeAll(() => {
  initCast({ db: makeTestDb(), clock: systemClock, random: () => 0.5, providers: {}, server: noServer, host: noHost, media: noMedia, music: noMusic, network: noNetwork });
});
beforeEach(async () => {
  mockPush.mockClear();
  closeTvPicker();
  await set({ phase: 'disconnected', tv: null, connectingTo: null, status: 'idle', queue: { entries: [], index: 0, repeat: 'off', shuffle: false } });
});

function PickerOpen({ tell }: { tell: (open: boolean) => void }) {
  const open = useTvPickerOpen();
  useEffect(() => void tell(open));
  return null;
}

function TvButton() {
  const b = useTvButton();
  return (
    <Pressable testID="tv-button" accessibilityLabel={b.spoken} onPress={b.open}>
      <Text>{b.word}</Text>
    </Pressable>
  );
}
function Thin() {
  return <View testID="thin" style={{ width: `${Math.round(useProgress() * 100)}%` }} />;
}
function MiniPlayer({ drawn }: { drawn?: () => void }) {
  const m = useMiniPlayer();
  const pull = usePullUp(() => m?.open());
  useEffect(() => void drawn?.());
  if (!m) return null;
  return (
    <View testID="mini-player" {...pull}>
      {m.progress ? <Thin /> : null}
      <Pressable accessibilityLabel={`${m.item.name}, ${m.line}`} onPress={m.open} />
      <Pressable accessibilityLabel={m.pause ? 'Pause' : 'Play'} onPress={m.toggle} />
      <Pressable accessibilityLabel="Next" disabled={!m.next} onPress={m.goNext} />
    </View>
  );
}
function SeekBar() {
  const s = useSeekBar(18);
  return (
    <View testID="seek" {...s.bar}>
      <Text>{`${s.time} ${s.total}${s.locked ? ' locked' : ''}`}</Text>
    </View>
  );
}

it('TV button: four states, in words and spoken; a tap opens "Cast to"', async () => {
  const seen = { open: false };
  const d = await draw(
    <>
      <TvButton />
      <PickerOpen tell={(o) => (seen.open = o)} />
    </>,
  );
  const now = () => {
    const b = byId(d.all(), 'tv-button')!;
    return [textOf(b), b.props.accessibilityLabel];
  };
  expect(now()).toEqual(['Connect', 'Connect to a TV']);
  await set({ phase: 'connecting', connectingTo: 'Living Room TV' });
  expect(now()).toEqual(['Connecting…', 'Connecting to Living Room TV']);
  await set({ phase: 'connected', tv: tv(), connectingTo: null });
  expect(now()).toEqual(['Living Room TV', 'Connected to Living Room TV']);
  await set({ phase: 'reconnecting' });
  expect(now()).toEqual(['Reconnecting…', 'Reconnecting to Living Room TV']);
  await tap(byId(d.all(), 'tv-button'));
  expect(seen.open).toBe(true);
  await d.unmount();
});

it('mini-player: only with a queue; opens the player, asks for a TV when there is none', async () => {
  const seen = { open: false };
  const d = await draw(
    <>
      <MiniPlayer />
      <PickerOpen tell={(o) => (seen.open = o)} />
    </>,
  );
  expect(byId(d.all(), 'mini-player')).toBeUndefined();

  const { queue } = createQueue([film('One.mp4'), film('Two.mp4')], {}, () => 0.5);
  await set({ queue });
  await tap(byLabel(d.all(), 'One.mp4, Not connected'));
  expect(mockPush).toHaveBeenCalledWith('/player');
  await tap(byLabel(d.all(), 'Play'));
  expect(seen.open).toBe(true);

  await set({ phase: 'connected', tv: tv(), status: 'playing' });
  expect(byLabel(d.all(), 'One.mp4, Living Room TV')).toBeDefined();
  expect(byLabel(d.all(), 'Pause')).toBeDefined();
  expect(byLabel(d.all(), 'Next')!.props.accessibilityState?.disabled).toBeFalsy();
  await set({ queue: { ...queue, index: 1 }, phase: 'reconnecting' });
  expect(byLabel(d.all(), 'Two.mp4, Reconnecting…')).toBeDefined();
  expect(byLabel(d.all(), 'Next')!.props.accessibilityState.disabled).toBe(true);
  await d.unmount();
});

it('mini-player: the ten lines of product.md §4.2', () => {
  const photo = { ...film('Beach.jpg'), kind: 'photo' as const };
  const films = createQueue([film('One.mp4')], {}, () => 0.5).queue;
  const photos = { ...createQueue([photo, photo, photo], {}, () => 0.5).queue, index: 2 };
  const on = (p: Partial<CastSnapshot>) => miniLine({ phase: 'connected', tv: tv(), status: 'playing', problem: null, queue: films, ...p });
  const takenOver = { code: 'takenOver' } as CastSnapshot['problem'];
  expect([
    on({}),
    on({ status: 'paused' }),
    on({ status: 'loading' }),
    on({ phase: 'reconnecting' }),
    on({ phase: 'disconnected', tv: null, status: 'failed' }),
    on({ queue: photos }),
    on({ status: 'idle' }),
    on({ status: 'finished' }),
    on({ status: 'failed' }),
    on({ status: 'stopped', problem: takenOver }),
    // Another phone took the TV: the session is gone as well.
    on({ phase: 'disconnected', tv: null, status: 'idle', problem: takenOver }),
  ]).toEqual([
    'Living Room TV', 'Paused on Living Room TV', 'Loading on TV…', 'Reconnecting…', 'Not connected', '3 of 3 · Living Room TV', 'Ready on Living Room TV',
    'Queue finished', 'Couldn’t play', 'Stopped on the TV', 'Stopped on the TV',
  ]);
});

it('mini-player: a finger going up opens the player, sideways does not', async () => {
  const { queue } = createQueue([film('One.mp4')], {}, () => 0.5);
  await set({ queue });
  const d = await draw(<MiniPlayer />);
  const bar = byId(d.all(), 'mini-player')!.props;
  const at = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } });
  expect(bar.onStartShouldSetResponderCapture(at(100, 700))).toBe(false);
  expect(bar.onMoveShouldSetResponderCapture(at(160, 670))).toBe(false);
  expect(bar.onMoveShouldSetResponderCapture(at(104, 660))).toBe(true);
  await act(async () => bar.onResponderGrant());
  expect(mockPush).toHaveBeenCalledWith('/player');
  await d.unmount();
});

it('while a film plays only the seek bar and the thin line are drawn again', async () => {
  jest.useFakeTimers();
  const { queue } = createQueue([film('One.mp4')], {}, () => 0.5);
  await set({ queue, phase: 'connected', tv: tv(), status: 'playing' });
  await act(async () => inside().setProgress(60_000, 600_000, true));
  const count = { mini: 0 };
  const d = await draw(
    <>
      <MiniPlayer drawn={() => void count.mini++} />
      <SeekBar />
    </>,
  );
  const said = () => byId(d.all(), 'seek')!.props.accessibilityValue.text;
  const thin = () => byId(d.all(), 'thin')!.props.style.width;
  expect([said(), thin()]).toEqual(['1:00 of 10:00', '10%']);
  await act(async () => jest.advanceTimersByTime(61_000));
  expect(said()).toMatch(/^2:0[01] of 10:00$/);
  expect(thin()).toBe('20%');
  expect(count.mini).toBe(1);
  await d.unmount();
  jest.useRealTimers();
});

it('a TV that cannot seek: the bar is locked and says so', async () => {
  await set({ queue: createQueue([film('One.mp4')], {}, () => 0.5).queue, phase: 'connected', tv: tv(false), status: 'playing' });
  await act(async () => inside().setProgress(0, 600_000, false));
  const d = await draw(<SeekBar />);
  expect(textOf(byId(d.all(), 'seek')!)).toBe('0:00 10:00 locked');
  expect(byId(d.all(), 'seek')!.props.accessibilityHint).toBe('This TV doesn’t support seeking for this file.');
  await d.unmount();
});

it('"Sleep timer ended": one toast, once', async () => {
  function Notices() {
    useCastNotices();
    return null;
  }
  hideToast();
  const d = await draw(<Notices />);
  await set({ notice: 'sleepEnded' });
  expect(toasts.get()?.message).toBe('Sleep timer ended. Casting stopped.');
  expect(cast().getSnapshot().notice).toBeNull();
  await d.unmount();
});

function Slider(o: SliderOptions) {
  const { bar } = useSlider({ knob: 18, ...o });
  return <View testID="s" {...bar} />;
}

describe('slider', () => {
  const at = (x: number, y = 0) => ({ nativeEvent: { locationX: x, pageX: x, pageY: y } });
  it('drag: shows the place, tells it once at the end; the screen reader goes in steps', async () => {
    const onCommit = jest.fn();
    const onDrag = jest.fn();
    const d = await draw(<Slider label="TV volume" value={0.2} valueText="20 %" onCommit={onCommit} onDrag={onDrag} />);
    const bar = () => byId(d.all(), 's')!.props;
    await act(async () => bar().onLayout({ nativeEvent: { layout: { width: 218 } } }));
    await act(async () => bar().onResponderGrant(at(59)));
    await act(async () => bar().onResponderMove(at(109)));
    expect(onCommit).not.toHaveBeenCalled();
    expect(bar().onResponderTerminationRequest()).toBe(false);
    await act(async () => bar().onResponderRelease(at(159)));
    expect(onCommit.mock.calls).toEqual([[0.75]]);
    expect(onDrag.mock.calls.map(([v]) => v)).toEqual([0.5, 0.75, null]);
    // A tap goes there at once.
    await act(async () => bar().onResponderGrant(at(109)));
    await act(async () => bar().onResponderRelease(at(110)));
    expect(onCommit).toHaveBeenLastCalledWith(0.505);
    // Scrolling the page with the finger on the bar changes nothing.
    onCommit.mockClear();
    await act(async () => bar().onResponderGrant(at(59)));
    await act(async () => bar().onResponderMove(at(62, 40)));
    expect(bar().onResponderTerminationRequest()).toBe(true);
    await act(async () => bar().onResponderRelease(at(90, 80)));
    expect(onCommit).not.toHaveBeenCalled();
    await act(async () => bar().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
    expect(onCommit).toHaveBeenLastCalledWith(0.25);
    await d.unmount();
  });

  it('locked: does not move, a tap says why', async () => {
    const onCommit = jest.fn();
    const d = await draw(<Slider label="Position" value={0.2} valueText="" onCommit={onCommit} locked why="This TV doesn’t support seeking for this file." />);
    const bar = byId(d.all(), 's')!.props;
    await act(async () => bar.onResponderGrant(at(50)));
    await act(async () => bar.onResponderRelease(at(50)));
    expect(onCommit).not.toHaveBeenCalled();
    expect(toasts.get()?.message).toBe('This TV doesn’t support seeking for this file.');
    await d.unmount();
  });
});
