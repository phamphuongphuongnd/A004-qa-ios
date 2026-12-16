/** S-24 without a look: find or type, pair, every way it can end. */
import { act } from 'react';

import { db, getSettings, listDevices } from '@/db';
import type { PairingUi, RemoteBrand, RemoteDevice } from '@/remotes';

import { cleanCode, pairingView, useAddTv, useCodeBoxes, useSecondsLeft, type PairingView } from '../pairing';
import { run, tell, type FakeRemotes } from '../testing/fakeRemotes';

const mockNav = { back: jest.fn(), tab: jest.fn() };
let mockSystemBack: (() => boolean) | null = null;
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => undefined }) }));
jest.mock('@/db', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeDb());
jest.mock('@/remotes', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeRemotes());
jest.mock('@/ui/navigation', () => ({ goBack: () => mockNav.back(), goToTab: (x: string) => mockNav.tab(x) }));
jest.mock('@/ui/backHandler', () => ({ useBackStep: (on: boolean, f: () => boolean) => void (mockSystemBack = on ? f : null) }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (f: () => void) => useEffect(f, [f]), useIsFocused: () => true };
});

type Testing = typeof import('../testing/fakeRemotes');
const fake = jest.requireMock('@/remotes') as FakeRemotes;
const tvOf = (brand: RemoteBrand, name: string, n: number): RemoteDevice => ({ id: `${brand}-${n}`, brand, name, ip: `192.168.1.${n}` });
const Q60 = tvOf('samsung', 'Samsung Q60', 21);
const GOOGLE = tvOf('androidtv', 'Living Room TV', 22);
const FIRE = tvOf('firetv', 'Kitchen Fire TV', 23);
const ROKU = tvOf('roku', 'Den Roku', 24);
const ending = (code: string) => async () => Promise.reject(new fake.RemoteError(code as never));
const untilLeft = (signal: AbortSignal) => new Promise<string>((_, no) => signal.addEventListener('abort', () => no(new fake.RemoteError('cancelled'))));

beforeEach(async () => {
  for (const d of listDevices(db)) await fake.remotes().forget(d.id);
  fake.restart();
  jest.clearAllMocks();
});
afterAll(() => fake.restart());

describe('step 1, the list', () => {
  it('looks by itself, shows maker and kind, again with refresh; leaving the page ends the search', async () => {
    fake.world.nearby = [Q60, GOOGLE, ROKU, FIRE];
    const s = await run(useAddTv);
    expect(s.now.list).toMatchObject({ view: 'found', running: true });
    expect(s.now.list.found.map((f) => [f.name, f.kind])).toEqual([['Den Roku', 'Roku'], ['Kitchen Fire TV', 'Fire TV'], ['Living Room TV', 'Android TV'], ['Samsung Q60', 'Samsung']]);
    expect(s.now.list.brands.map((b) => b.name)).toEqual(['Samsung', 'LG', 'Android TV', 'Roku', 'Fire TV']);
    fake.world.nearby = [];
    const before = fake.world.searches;
    await s.tell(() => s.now.list.refresh());
    expect([s.now.list.view, fake.world.searches - before]).toEqual(['looking', 5]);
    await s.tell(() => fake.remotes().stopSearch());
    expect(s.now.list.view).toBe('none');
    await s.tell(() => s.now.list.refresh());
    await s.end();
    expect(fake.remotes().getSnapshot().search.running).toBe(false);
  });

  it('no Wi-Fi: E-01, and it looks again when the Wi-Fi is back; iPhone without permission', async () => {
    const s = await run(useAddTv);
    await s.tell(() => fake.world.wifi(false));
    expect(s.now.list.view).toBe('noWifi');
    const before = fake.world.searches;
    await s.tell(() => fake.world.wifi(true));
    expect([s.now.list.view, fake.world.searches - before]).toEqual(['looking', 5]);
    fake.world.allowed = false;
    await s.tell(() => s.now.list.refresh());
    expect(s.now.list.view).toBe('notAllowed');
    await s.end();
  });
});

describe('step 2, the address', () => {
  it('empty or wrong: said at the field; nobody there: said too; found: goes on to pairing and Back comes here', async () => {
    fake.world.pair = (_, __, signal) => untilLeft(signal);
    const s = await run(useAddTv);
    await s.tell(() => s.now.list.pickBrand('samsung'));
    expect([s.now.step, fake.remotes().getSnapshot().search.running]).toEqual(['ip', false]);
    const focus = jest.fn();
    s.now.ip.field.ref({ focus });
    await s.tell(() => s.now.ip.submit());
    expect([s.now.ip.field.error, focus.mock.calls.length]).toEqual(['Enter the TV’s IP address.', 1]);
    await s.tell(() => s.now.ip.change(' 8.8.8.8'));
    expect(s.now.ip.field.error).toBeNull();
    await s.tell(() => s.now.ip.submit());
    expect(s.now.ip.field.error).toBe('Enter the TV’s IP address.');
    await s.tell(() => s.now.ip.change('192.168.1.21 '));
    await s.tell(() => s.now.ip.submit());
    expect(s.now.ip).toMatchObject({ looking: false, field: { error: 'No TV answered at that address.' } });
    fake.world.atAddress = [Q60];
    await s.tell(() => s.now.ip.submit());
    expect([s.now.step, s.now.pair.name, s.now.pair.view]).toEqual(['pair', 'Samsung Q60', { step: 'contact' }]);
    await s.tell(() => mockSystemBack!());
    expect([s.now.step, s.now.ip.value, fake.remotes().getSnapshot().pairing]).toEqual(['ip', '192.168.1.21 ', null]);
    // Another maker: the old error does not come along.
    await s.tell(() => s.now.back());
    await s.tell(() => s.now.list.pickBrand('lg'));
    expect(s.now.ip).toMatchObject({ brand: 'lg', field: { error: null } });
    await s.end();
  });
});

it('step 2: an address that answers after the person went back starts nothing', async () => {
  let answer!: () => void;
  fake.world.probing = new Promise((r) => (answer = r));
  fake.world.atAddress = [Q60];
  const s = await run(useAddTv);
  await s.tell(() => s.now.list.pickBrand('samsung'));
  await s.tell(() => s.now.ip.change('192.168.1.21'));
  await s.tell(() => void s.now.ip.submit());
  expect(s.now.ip.looking).toBe(true);
  await s.tell(() => s.now.back());
  await s.tell(() => answer());
  expect([s.now.step, s.now.ip.looking, fake.remotes().getSnapshot().pairing]).toEqual(['list', false, null]);
  await s.end();
});

describe('step 3, pairing', () => {
  it('Samsung: connecting, then "choose Allow" with its time, then the Remote tab', async () => {
    let prompt!: () => void;
    let allow!: (secret: string) => void;
    fake.world.pair = (_, ui) => new Promise((yes) => ((prompt = ui.onPrompt), (allow = yes)));
    const s = await run(useAddTv);
    await s.tell(() => s.now.list.pick(Q60));
    expect(s.now.pair).toMatchObject({ name: 'Samsung Q60', view: { step: 'contact' } });
    await s.tell(() => prompt());
    expect(s.now.pair.view).toMatchObject({ step: 'allow', endsAt: expect.any(Number) });
    await s.tell(() => allow('token'));
    expect(mockNav.tab).toHaveBeenCalledWith('remote');
    expect(getSettings(db).currentRemoteId).toBe(listDevices(db)[0]!.id);
    await s.end();
  });

  it('"Cancel" hangs up and goes back to the list, where it looks again; a late answer changes nothing', async () => {
    let allow!: (secret: string) => void;
    fake.world.pair = () => new Promise((yes) => (allow = yes));
    const s = await run(useAddTv);
    await s.tell(() => s.now.list.pick(Q60));
    await s.tell(() => s.now.back());
    expect([s.now.step, s.now.list.running, mockNav.back.mock.calls.length]).toEqual(['list', true, 0]);
    await s.tell(() => allow('late'));
    expect([mockNav.tab.mock.calls, listDevices(db)]).toEqual([[], []]);
    await s.tell(() => s.now.back());
    expect(mockNav.back).toHaveBeenCalledTimes(1);
    await s.end();
  });

  it.each([
    [Q60, 'denied', 'The TV didn’t allow the connection.', 'Choose Allow when the TV asks.'],
    [Q60, 'timeout', 'The TV didn’t answer.', 'Check that the TV is on and on the same Wi-Fi.'],
    [GOOGLE, 'unreachable', 'The TV didn’t answer.', 'Check that the TV is on and on the same Wi-Fi.'],
    [Q60, 'blocked', 'This TV is blocking remote apps', 'Allow mobile devices in the TV’s connection settings, then try again.'],
    [ROKU, 'blocked', 'Roku is blocking remote apps', 'On your Roku, open Settings → System → Advanced system settings → Control by mobile apps, and choose Enabled.'],
  ])('%# %s', async (device, code, title, body) => {
    fake.world.pair = ending(code);
    const s = await run(useAddTv);
    await s.tell(() => s.now.list.pick(device));
    expect(s.now.pair.view).toEqual({ step: 'failed', title, body });
    fake.world.pair = async () => 'secret';
    await s.tell(() => s.now.pair.tryAgain());
    expect(mockNav.tab).toHaveBeenCalledWith('remote');
    await s.end();
  });

  it('"Pair" from S-23 starts with that TV at once, looks for no other, and Back leaves', async () => {
    let id!: string | null;
    await tell(async () => void (id = await fake.remotes().pair(Q60)));
    fake.world.pair = (_, __, signal) => untilLeft(signal);
    fake.world.searches = 0;
    const s = await run(() => useAddTv(id!));
    expect([s.now.step, s.now.pair.name, fake.world.searches, fake.remotes().getSnapshot().pairing?.phase]).toEqual(['pair', 'Samsung Q60', 0, 'connecting']);
    await s.tell(() => s.now.back());
    expect(mockNav.back).toHaveBeenCalledTimes(1);
    await s.end();
    // A TV that was forgotten meanwhile: the list.
    const gone = await run(() => useAddTv('no-such-tv'));
    expect(gone.now.step).toBe('list');
    await gone.end();
  });

  it('closing the page hangs up', async () => {
    let left = false;
    fake.world.pair = (_, __, signal) => (signal.addEventListener('abort', () => (left = true)), untilLeft(signal));
    const s = await run(useAddTv);
    await s.tell(() => s.now.list.pick(Q60));
    await s.end();
    expect([left, fake.remotes().getSnapshot().pairing]).toEqual([true, null]);
  });
});

describe('the code', () => {
  it('six boxes: incomplete is said, wrong empties them, right goes to the tab', async () => {
    const asked: boolean[] = [];
    const given: string[] = [];
    fake.world.pair = async (_, ui: PairingUi) => {
      let wrong = false;
      for (;;) {
        asked.push(wrong);
        const code = await ui.askCode(wrong, { length: 6, digitsOnly: false });
        given.push(code);
        await new Promise((r) => setTimeout(r, 60));
        if (code === 'A7C2E9') return 'secret';
        wrong = true;
      }
    };
    const s = await run(useAddTv);
    await s.tell(() => s.now.list.pick(GOOGLE));
    expect(s.now.pair.view).toEqual({ step: 'code', length: 6, digitsOnly: false, wrong: false, checking: false });
    const c = await run(() => {
      const view = pairingView(fake.useRemote((x) => x.pairing));
      return useCodeBoxes(view as Extract<PairingView, { step: 'code' }>);
    });
    expect(c.now).toMatchObject({ boxes: ['', '', '', '', '', ''], next: 0, hint: 'It has 6 letters and numbers.', error: null });
    await c.tell(() => c.now.change('a7c'));
    expect(c.now).toMatchObject({ value: 'A7C', next: 3 });
    await c.tell(() => expect(c.now.submit()).toBe(false));
    expect([c.now.incomplete, given]).toEqual([true, []]);
    await c.tell(() => c.now.change('a7c-2e8'));
    expect(c.now).toMatchObject({ next: -1, incomplete: false });
    await c.tell(() => expect(c.now.submit()).toBe(true));
    // Being checked: typing and a second tap change nothing.
    await act(async () => (c.now.change('x'), void c.now.submit()));
    expect(c.now.value).toBe('A7C2E8');
    await c.tell(() => new Promise((r) => setTimeout(r, 80)));
    expect(c.now).toMatchObject({ value: '', error: 'That code didn’t match. Try again.' });
    await c.tell(() => c.now.change('A'));
    expect(c.now.error).toBeNull();
    await c.tell(() => c.now.change('A7C2E9'));
    expect(mockNav.tab).not.toHaveBeenCalled();
    await act(async () => void c.now.submit());
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    await c.end();
    await s.tell(() => new Promise((r) => setTimeout(r, 80)));
    expect([asked, given]).toEqual([[false, true], ['A7C2E8', 'A7C2E9']]);
    expect(mockNav.tab).toHaveBeenCalledWith('remote');
    await s.end();
  });

  it('four digits of a Fire TV take digits only', () => {
    expect(cleanCode('12 a34 5', { length: 4, digitsOnly: true })).toBe('1234');
    expect(cleanCode(' a1-b2 c3d', { length: 6, digitsOnly: false })).toBe('A1B2C3');
  });
});

it('"Waiting… 24 s" counts down and never below nothing', async () => {
  jest.useFakeTimers({ now: 1_000_000 });
  const ends = 1_002_500;
  let left = 0;
  const show = (n: number) => void (left = n);
  const { createRoot } = jest.requireActual('test-renderer') as typeof import('test-renderer');
  function Line() {
    'use no memo';
    show(useSecondsLeft(ends));
    return null;
  }
  const root = createRoot();
  await act(async () => root.render(<Line />));
  const seen = [left];
  for (let i = 0; i < 4; i++) {
    await act(async () => void jest.advanceTimersByTime(1000));
    seen.push(left);
  }
  expect(seen).toEqual([3, 2, 1, 0, 0]);
  await act(async () => root.unmount());
  jest.useRealTimers();
});
