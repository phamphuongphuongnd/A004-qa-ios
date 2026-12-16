/** Required fields (A001 / A008 pattern), and the question before a form with changes is left. */
import { act } from 'react';

import { useDiscardGuard } from '../discard';
import { firstErrorField, useFormCheck } from '../form';
import { draw } from '../testing';

let mockPrevent: { on: boolean; leave: (e: { repeat: () => void }) => void };
jest.mock('expo-router', () => ({
  usePreventRemove: (on: boolean, leave: (e: { repeat: () => void }) => void) => {
    mockPrevent = { on, leave };
  },
}));

it('first error in the order of the screen, not of the checks', () => {
  expect(firstErrorField(['host', 'share'], { share: 'b', host: 'a' })).toBe('host');
  expect(firstErrorField(['host', 'share'], { host: null })).toBeNull();
});

it('Save on an empty form: every field says what is missing, the cursor goes to the first; typing takes its error away', async () => {
  const typed = { host: '', share: '' };
  const focus = { host: jest.fn(), share: jest.fn() };
  let form!: ReturnType<typeof useFormCheck<'host' | 'share'>>;
  const take = (f: typeof form) => (form = f);
  function Form() {
    const f = useFormCheck(['host', 'share'], () => ({ host: typed.host ? null : 'Enter the server address.', share: typed.share ? null : 'Enter the shared folder name.' }));
    take(f);
    return null;
  }
  const d = await draw(<Form />);
  form.field('host').ref({ focus: focus.host });
  form.field('share').ref({ focus: focus.share });
  let ok = true;
  await act(async () => void (ok = form.submit()));
  expect(ok).toBe(false);
  expect([form.field('host').error, form.field('share').error]).toEqual(['Enter the server address.', 'Enter the shared folder name.']);
  expect([focus.host.mock.calls.length, focus.share.mock.calls.length]).toEqual([1, 0]);

  typed.host = '192.168.1.20';
  await act(async () => form.changed('host'));
  expect(form.field('host').error).toBeNull();
  await act(async () => void form.submit());
  expect(focus.share).toHaveBeenCalledTimes(1);

  typed.share = 'video';
  await act(async () => void (ok = form.submit()));
  expect([ok, form.errors]).toEqual([true, { host: null, share: null }]);
  // What the server found is shown the same way.
  await act(async () => void form.show({ share: 'This folder doesn’t exist on the server.' }));
  expect(focus.share).toHaveBeenCalledTimes(2);
  await d.unmount();
});

it('leaving a changed form asks; Discard lets go BEFORE it leaves (A008 B-47); a saved form does not ask', async () => {
  let guard!: ReturnType<typeof useDiscardGuard>;
  const take = (g: typeof guard) => (guard = g);
  function Form({ dirty, saved }: { dirty: boolean; saved?: boolean }) {
    take(useDiscardGuard(dirty, saved));
    return null;
  }
  const d = await draw(<Form dirty={false} />);
  expect(mockPrevent.on).toBe(false);
  await d.update(<Form dirty />);
  expect(mockPrevent.on).toBe(true);
  const leave = jest.fn();
  await act(async () => mockPrevent.leave({ repeat: leave }));
  expect(guard.asking).toBe(true);
  await act(async () => guard.keep());
  expect([guard.asking, leave.mock.calls.length]).toEqual([false, 0]);
  await act(async () => mockPrevent.leave({ repeat: leave }));
  await act(async () => guard.discard());
  expect([leave.mock.calls.length, mockPrevent.on]).toEqual([1, false]);
  await d.unmount();

  const again = await draw(<Form dirty saved />);
  expect(mockPrevent.on).toBe(false);
  await again.unmount();
});
