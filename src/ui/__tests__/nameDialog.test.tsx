import { act } from 'react';

import { NAME_MAX, NameCard } from '../Dialog';
import { byLabel, draw, nodesOf, type Node } from '../testing';

jest.mock('expo-router', () => ({}));

const input = (all: Node[]) => all.find((n) => 'maxLength' in n.props && 'onChangeText' in n.props)!;

it('the name field stops at 60 and says what to type; a long name is never "Enter a name."', async () => {
  const check = jest.fn((n: string) => (n ? null : 'Enter a name.'));
  const done = jest.fn();
  const d = await draw(<NameCard title="New playlist" confirmLabel="Create" placeholder="Movie night" check={check} onConfirm={done} onCancel={() => undefined} />);
  const field = input(d.all());
  expect([field.props.maxLength, NAME_MAX, field.props.placeholder]).toEqual([60, 60, 'Movie night']);
  await act(async () => field.props.onChangeText('x'.repeat(60)));
  await act(async () => byLabel(d.all(), 'Create')!.props.onClick({ stopPropagation: () => undefined, nativeEvent: {} }));
  expect(done).toHaveBeenCalledWith('x'.repeat(60));
  await d.unmount();
});

it('a field can be shorter than the default', async () => {
  const d = await draw(<NameCard title="t" confirmLabel="Ok" maxLength={20} check={() => null} onConfirm={() => undefined} onCancel={() => undefined} />);
  expect(input(d.all()).props.maxLength).toBe(20);
  expect(nodesOf(d.all()).length).toBeGreaterThan(0);
  await d.unmount();
});
