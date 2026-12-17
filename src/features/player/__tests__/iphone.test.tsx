/** iPhone stops the app in the background, and the TV with it: the two strips of S-12. Android never shows them. */
import { act } from 'react';
import { AppState, Pressable, Text } from 'react-native';

import { cast, type CastSnapshot } from '@/state';
import { setCast, startController, TV } from '@/features/library/testing/screen';
import { createQueue } from '@/queue/queue';
import { draw, tap, textOf } from '@/ui/testing';

import { useIphoneNotes } from '../useIphoneNotes';

jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => {} }) }));
jest.mock('@/db', () => (jest.requireActual('@/features/library/testing/db') as typeof import('@/features/library/testing/db')).testDbModule());
jest.mock('@/ui/platform', () => ({ IS_IOS: true, IS_ANDROID: false }));

function Notes() {
  const n = useIphoneNotes();
  return (
    <Pressable onPress={n.resume}>
      <Text>{`${n.keepOpen ? 'keep' : ''}${n.paused ? 'paused' : ''}`}</Text>
    </Pressable>
  );
}
let change: (s: string) => void = () => {};
beforeAll(() => void startController());
beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, l: (s: string) => void) => {
    change = l;
    return { remove: () => {} };
  }) as never);
});
const start = (p: Partial<CastSnapshot> = {}) =>
  setCast({ phase: 'connected', tv: TV, status: 'playing', queue: createQueue([{ key: 'f', kind: 'video', source: 'library', uri: 'x', name: 'Film' }], {}, () => 0.5).queue, ...p });

it('casting: keep it open; back from the background: paused, until Resume', async () => {
  await start();
  const d = await draw(<Notes />);
  const said = () => d.all().map(textOf)[0];
  expect(said()).toBe('keep');
  await act(async () => change('background'));
  await act(async () => change('active'));
  expect(said()).toBe('paused');
  const again = jest.spyOn(cast(), 'tryAgain').mockReturnValue();
  await tap(d.all().find((n) => n.props.onClick));
  expect([said(), again.mock.calls.length]).toEqual(['keep', 1]);
});

it('paused before, finished, or AirPlay: nothing to say', async () => {
  await start({ status: 'paused' });
  const d = await draw(<Notes />);
  await act(async () => change('background'));
  await act(async () => change('active'));
  expect(textOf(d.all()[0]!)).toBe('keep');
  await start({ status: 'finished' });
  expect(textOf(d.all()[0]!)).toBe('');
  await start({ tv: { ...TV!, target: { ...TV!.target, kind: 'airplay' } } });
  expect(textOf(d.all()[0]!)).toBe('');
});
