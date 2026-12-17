import * as IntentLauncher from 'expo-intent-launcher';

import { byLabel, draw, tap, textOf } from '@/ui/testing';

import { MirroringView, openMirroringSettings } from '../MirroringScreen';

jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, usePreventRemove: () => undefined, useIsFocused: () => true, usePathname: () => '/', useNavigation: () => ({}) }));
jest.mock('@/services/router', () => ({ router: { back: () => undefined, canGoBack: () => true, dismissTo: () => undefined } }));
jest.mock('@/state', () => {
  const snap = { phase: 'disconnected', tv: null, status: 'idle', queue: { entries: [], index: -1 }, volumeKeys: 0 };
  return { useCast: (f: (s: typeof snap) => unknown) => f(snap), cast: () => ({}), usePosition: () => ({ positionMs: 0, durationMs: 0 }), playerView: () => 'empty', showsPause: () => false };
});
jest.mock('expo-intent-launcher', () => ({ ActivityAction: { CAST_SETTINGS: 'cast' }, startActivityAsync: jest.fn() }));
const start = IntentLauncher.startActivityAsync as jest.Mock;

it('Android: the button opens the settings; Samsung\'s name is the second try; none = false', async () => {
  start.mockResolvedValueOnce(undefined);
  expect(await openMirroringSettings()).toBe(true);
  start.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(undefined);
  expect(await openMirroringSettings()).toBe(true);
  start.mockRejectedValue(new Error('x'));
  expect(await openMirroringSettings()).toBe(false);
});
it('Android has the button, iPhone three steps and no button', async () => {
  const onOpen = jest.fn();
  let d = await draw(<MirroringView ios={false} onOpen={onOpen} />);
  await tap(byLabel(d.all(), 'Open mirroring settings'));
  expect(onOpen).toHaveBeenCalled();
  await d.unmount();
  d = await draw(<MirroringView ios onOpen={onOpen} />);
  const words = d.all().map(textOf).join('\n');
  expect(words).toContain('Tap Screen Mirroring');
  expect(byLabel(d.all(), 'Open mirroring settings')).toBeUndefined();
  await d.unmount();
});
