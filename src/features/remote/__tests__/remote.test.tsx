/** S-23 without a look: what is shown when, which buttons, what the TV hears. */
import type { GestureResponderEvent } from 'react-native';

import { db, getDevice, getSettings, listDevices, rememberDevice, setSettings } from '@/db';
import type { RemoteBrand, RemoteDevice, RemoteFeatures, RemoteKey } from '@/remotes';

import { useRemoteKey, useTouchpad } from '../keys';
import { forgetRemote, forgetTv, useYourRemotes } from '../list';
import { useRemoteTab } from '../screen';
import { appColour, appLetter, useChannelNumber, useTvApps, useTypeOnTv } from '../sheets';
import { run, tell, type FakeRemotes } from '../testing/fakeRemotes';
import { remoteLayout, remoteView, usualFeatures } from '../view';

const mockPush = jest.fn();
const mockToast = jest.fn();
const mockTick = jest.fn(async () => undefined);
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => undefined }) }));
jest.mock('@/db', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeDb());
jest.mock('@/remotes', () => (jest.requireActual('../testing/fakeRemotes') as Testing).fakeRemotes());
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to) } }));
jest.mock('@/ui/toasts', () => ({ showToast: (m: string) => mockToast(m) }));
jest.mock('expo-haptics', () => ({
  AndroidHaptics: {}, ImpactFeedbackStyle: {},
  performAndroidHapticsAsync: () => mockTick(), impactAsync: () => mockTick(),
}));

type Testing = typeof import('../testing/fakeRemotes');
const fake = jest.requireMock('@/remotes') as FakeRemotes;
const tvOf = (brand: RemoteBrand, name: string, n: number): RemoteDevice => ({ id: `${brand}-${n}`, brand, name, ip: `192.168.1.${n}` });
const SAMSUNG = tvOf('samsung', 'Bedroom Samsung', 11);
const ROKU = tvOf('roku', 'Den Roku', 12);
const heard = () => fake.world.heard;
const pairWith = async (d: RemoteDevice) => {
  let id: string | null = null;
  await tell(async () => void (id = await fake.remotes().pair(d)));
  return id!;
};

beforeEach(async () => {
  for (const d of listDevices(db)) await fake.remotes().forget(d.id).then(() => forgetTv(d.id, true));
  fake.restart();
  setSettings(db, { vibrateOnTap: true, powerNoteShown: false });
  jest.clearAllMocks();
});

afterAll(() => fake.restart());

describe('what the tab shows', () => {
  it('nothing paired, then a TV: buttons bright only when it answered', async () => {
    const tab = await run(useRemoteTab);
    expect(tab.now).toMatchObject({ view: 'empty', id: null, layout: null });
    let answer!: (f: RemoteFeatures) => void;
    fake.world.connect = () => new Promise((r) => (answer = r));
    const id = await pairWith(SAMSUNG);
    expect(tab.now).toMatchObject({ view: 'remote', id, name: 'Bedroom Samsung', connected: false, beta: true, betaNote: true });
    expect(tab.now.layout?.tools).toEqual(['mode', 'keyboard', 'apps', 'numbers']);
    await tab.tell(() => answer({ ...usualFeatures('samsung'), apps: 'none' }));
    expect(tab.now).toMatchObject({ connected: true });
    expect(tab.now.layout?.tools).toEqual(['mode', 'keyboard', 'numbers']);

    // It drops out: the same buttons, dimmed, not the maker's usual ones.
    fake.world.connect = () => new Promise(() => undefined);
    await tab.tell(() => fake.world.drop());
    expect(tab.now).toMatchObject({ view: 'remote', connected: false });
    expect(tab.now.layout?.tools).toEqual(['mode', 'keyboard', 'numbers']);
    await tab.end();
  });

  it('off, "Turn on TV", no Wi-Fi, paired again, blocked', async () => {
    const at = (s: object) => remoteView({ current: { id: 'x', device: SAMSUNG }, status: 'unreachable', noWifi: false, wake: null, ...s });
    expect(at({})).toBe('lost');
    expect(at({ noWifi: true, status: 'needsPairing' })).toBe('noWifi');
    expect(at({ wake: { phase: 'waiting', endsAt: 1 }, status: 'connecting' })).toBe('turningOn');
    expect(at({ wake: { phase: 'failed', endsAt: 1 } })).toBe('turnOnFailed');
    expect(at({ status: 'needsPairing' })).toBe('pairAgain');
    expect(at({ status: 'blocked' })).toBe('blocked');
    expect(at({ status: 'connected' })).toBe('remote');
    expect(at({ current: null, noWifi: true })).toBe('empty');

    fake.world.macs = ['aa'];
    fake.world.connect = async () => Promise.reject(new fake.RemoteError('unreachable'));
    const tab = await run(useRemoteTab);
    const id = await pairWith(SAMSUNG);
    expect(tab.now).toMatchObject({ view: 'lost', canWake: true });
    await tab.tell(() => tab.now.wake());
    expect([tab.now.view, fake.world.woken]).toEqual(['turningOn', 1]);
    await tab.tell(() => fake.world.wifi(false));
    expect(tab.now.view).toBe('noWifi');
    fake.world.connect = async () => Promise.reject(new fake.RemoteError('notPaired'));
    await tab.tell(() => fake.world.wifi(true));
    expect(tab.now.view).toBe('pairAgain');
    tab.now.pairAgain();
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/remote/add', params: { tv: id } });
    await tab.end();
  });

  it('the Beta note stays away once closed, Touchpad is remembered; both for this TV only', async () => {
    const tab = await run(useRemoteTab);
    const first = await pairWith(SAMSUNG);
    await tab.tell(() => tab.now.hideBeta());
    await tab.tell(() => tab.now.switchMode());
    expect(tab.now).toMatchObject({ beta: true, betaNote: false, mode: 'touchpad' });
    await pairWith(ROKU);
    expect(tab.now).toMatchObject({ betaNote: true, mode: 'buttons' });
    await tab.tell(() => fake.remotes().select(first));
    expect(tab.now).toMatchObject({ betaNote: false, mode: 'touchpad' });
    await tab.tell(() => tab.now.switchMode());
    expect(tab.now.mode).toBe('buttons');
    await tab.end();
  });

  it('three layouts of product.md: all buttons, a Roku box, a Fire TV', () => {
    expect(remoteLayout(usualFeatures('lg'))).toEqual({ power: true, volume: true, mute: true, channel: true, menu: true, media: true, tools: ['mode', 'keyboard', 'apps', 'numbers'] });
    expect(remoteLayout(usualFeatures('roku'))).toEqual({ power: false, volume: false, mute: false, channel: false, menu: true, media: true, tools: ['mode', 'keyboard', 'apps'] });
    expect(remoteLayout(usualFeatures('firetv'))).toEqual({ power: true, volume: true, mute: true, channel: false, menu: true, media: true, tools: ['mode'] });
  });
});

/** As Pressable calls them. */
const FINGER = { nativeEvent: { changedTouches: [{}] } } as unknown as GestureResponderEvent;
const CLICK = { nativeEvent: {} } as GestureResponderEvent;
const inKey = (key: RemoteKey) =>
  run(() => {
    useRemoteTab();
    return useRemoteKey(key) as { onPressIn(): void; onPressOut(): void; onPress(e: GestureResponderEvent): void; accessibilityLabel: string };
  });

describe('keys', () => {
  it('a finger sends one press, whichever comes first, onPress or onPressOut; a screen reader one too', async () => {
    const key = await inKey('home');
    await pairWith(SAMSUNG);
    await key.tell(() => (key.now.onPressIn(), key.now.onPress(FINGER), key.now.onPressOut()));
    await key.tell(() => (key.now.onPressIn(), key.now.onPressOut(), key.now.onPress(FINGER)));
    expect(heard()).toEqual(['home', 'home']);
    await key.tell(() => key.now.onPress(CLICK));
    expect(heard()).toEqual(['home', 'home', 'home']);
    expect(mockTick).toHaveBeenCalledTimes(3);
    expect(key.now.accessibilityLabel).toBe('Home');
    await key.end();
  });

  it('lifting one finger does not end what another one holds; a button that goes away lets go', async () => {
    const volume = await inKey('volumeUp');
    const mute = await run(() => useRemoteKey('mute') as { onPressIn(): void; onPressOut(): void });
    await pairWith(SAMSUNG);
    await tell(() => mute.now.onPressIn());
    await tell(() => volume.now.onPressIn());
    await tell(() => mute.now.onPressOut());
    expect(fake.remotes().heldKey).toBe('volumeUp');
    await volume.end();
    expect(fake.remotes().heldKey).toBeNull();
    await mute.end();
  });

  it('a dimmed button says "Connecting…", does not buzz; no buzz when it is off in Settings', async () => {
    fake.world.connect = () => new Promise(() => undefined);
    const key = await inKey('up');
    await pairWith(SAMSUNG);
    await key.tell(() => key.now.onPressIn());
    expect([heard(), mockToast.mock.calls, mockTick.mock.calls.length]).toEqual([[], [['Connecting…']], 0]);
    await key.end();

    fake.restart();
    setSettings(db, { vibrateOnTap: false });
    const on = await inKey('up');
    await on.tell(() => on.now.onPress(CLICK));
    expect([heard(), mockTick.mock.calls.length]).toEqual([['up'], 0]);
    await on.end();
  });

  it('Power: the note about turning on, the first time only, also after the app was closed', async () => {
    const key = await inKey('power');
    await pairWith(SAMSUNG);
    await key.tell(() => (key.now.onPressIn(), key.now.onPressOut()));
    await key.tell(() => (key.now.onPressIn(), key.now.onPressOut()));
    expect(heard()).toEqual(['power', 'power']);
    expect(getSettings(db).powerNoteShown).toBe(true);
    expect(mockToast.mock.calls).toEqual([['Turning on may not work if your TV switches off Wi-Fi.']]);
    await key.end();
  });
});

describe('touchpad', () => {
  type Pad = Record<'onResponderGrant' | 'onResponderMove' | 'onResponderEnd' | 'onResponderRelease' | 'onResponderTerminate', (e: unknown) => unknown> & {
    onAccessibilityAction(e: unknown): void;
    accessibilityActions: { name: string }[];
  };
  const at = (id: number, x: number, y: number, touches = [[id, x, y]]) => ({
    nativeEvent: { identifier: id, pageX: x, pageY: y, touches: touches.map(([i, px, py]) => ({ identifier: i, pageX: px, pageY: py })) },
  });
  const pad = async () => {
    const p = await run(() => {
      useRemoteTab();
      return useTouchpad() as unknown as Pad;
    });
    await pairWith(SAMSUNG);
    return p;
  };

  it('tap = OK, swipe = its arrow, and the end is told twice by the system but counts once', async () => {
    const p = await pad();
    await p.tell(() => {
      expect(p.now.onResponderGrant(at(0, 100, 100))).toBe(true);
      p.now.onResponderEnd(at(0, 101, 100));
      p.now.onResponderRelease(at(0, 101, 100));
    });
    expect(heard()).toEqual(['ok']);
    await p.tell(() => {
      p.now.onResponderGrant(at(0, 100, 100));
      p.now.onResponderMove(at(0, 160, 105));
      p.now.onResponderEnd(at(0, 160, 105));
      p.now.onResponderRelease(at(0, 160, 105));
    });
    expect(heard()).toEqual(['ok', 'right']);
    expect(fake.remotes().heldKey).toBeNull();
    await p.end();
  });

  it('a second finger changes nothing; a finger taken away by the system, or the pad going, lets go', async () => {
    const p = await pad();
    await p.tell(() => {
      p.now.onResponderGrant(at(0, 100, 100));
      p.now.onResponderMove(at(1, 300, 300, [[1, 300, 300], [0, 100, 170]]));
      p.now.onResponderEnd(at(1, 300, 300));
    });
    expect(fake.remotes().heldKey).toBe('down');
    await p.tell(() => p.now.onResponderTerminate(at(0, 100, 170)));
    expect(fake.remotes().heldKey).toBeNull();
    await p.tell(() => (p.now.onResponderGrant(at(0, 0, 0)), p.now.onResponderMove(at(0, 0, 90))));
    expect(fake.remotes().heldKey).toBe('down');
    await p.end();
    expect(fake.remotes().heldKey).toBeNull();
  });

  it('a screen reader has every direction and OK', async () => {
    const p = await pad();
    for (const { name } of p.now.accessibilityActions) await p.tell(() => p.now.onAccessibilityAction({ nativeEvent: { actionName: name } }));
    expect(heard()).toEqual(['ok', 'up', 'down', 'left', 'right']);
    await p.end();
  });
});

describe('Your remotes', () => {
  it('lists the paired TVs with ✓, changes between them; a TV only for casting is not there', async () => {
    rememberDevice(db, [{ kind: 'cast', id: 'c', name: 'Kitchen', ip: '192.168.1.99' } as never], 1);
    const list = await run(useYourRemotes);
    const samsung = await pairWith(SAMSUNG);
    const google = await pairWith({ ...tvOf('androidtv', 'Living Room TV', 13), model: 'Chromecast with Google TV' });
    expect(list.now.lines.map((l) => [l.name, l.kind, l.current]).sort()).toEqual([['Bedroom Samsung', 'Samsung', false], ['Living Room TV', 'Google TV', true]]);
    await list.tell(() => list.now.select(samsung));
    expect(list.now.lines.find((l) => l.current)?.id).toBe(samsung);
    await list.tell(() => forgetRemote(samsung));
    expect(list.now.lines).toMatchObject([{ id: google, current: true }]);
    expect([...fake.world.secrets.keys()]).toEqual([`remote.${google}`]);
    await list.tell(() => forgetRemote(google));
    expect([list.now.lines, fake.remotes().getSnapshot().status]).toEqual([[], 'none']);
    await list.end();
  });

  it('forgetting another TV leaves the one in hand alone; Settings takes row, remote and secret', async () => {
    const samsung = await pairWith(SAMSUNG);
    const roku = await pairWith(ROKU);
    await tell(() => forgetTv(samsung, true));
    expect([getDevice(db, samsung), fake.remotes().getSnapshot().current?.id]).toEqual([null, roku]);
    expect([...fake.world.secrets.keys()]).toEqual([`remote.${roku}`]);
  });
});

describe('Type on TV', () => {
  const open = async () => {
    const s = await run(() => (useRemoteTab(), useTypeOnTv('Bedroom Samsung')));
    await pairWith(SAMSUNG);
    return s;
  };
  it('sends and empties the field; no text box: says so and keeps the words', async () => {
    const s = await open();
    expect(s.now.send()).toBe(false);
    await s.tell(() => s.now.change('Phở 2'));
    fake.world.text = 'noTextBox';
    await s.tell(() => s.now.send());
    expect(s.now).toMatchObject({ text: 'Phở 2', error: 'No text box is open on the TV. Open one, then send again.', busy: false });
    fake.world.text = 'unknown';
    await s.tell(() => s.now.send());
    expect(s.now).toMatchObject({ text: '', error: null, busy: false });
    await s.end();
  });
  it('what is typed while the last words are on their way stays', async () => {
    const s = await open();
    let taken!: (r: 'sent') => void;
    fake.world.text = new Promise((r) => (taken = r));
    await s.tell(() => s.now.change('one'));
    await s.tell(() => s.now.send());
    expect(s.now.busy).toBe(true);
    await s.tell(() => s.now.change('two'));
    await s.tell(() => (s.now.send(), taken('sent')));
    expect([s.now.text, s.now.busy, heard()]).toEqual(['two', false, ['text:one']]);
    await s.end();
  });
  it('every quick tap on "Delete" counts, in order; a lost TV is said under the field', async () => {
    const s = await open();
    await s.tell(() => (s.now.deleteOne(), s.now.deleteOne(), s.now.deleteOne(), s.now.enter()));
    expect(heard()).toEqual(['delete', 'delete', 'delete', 'enter']);
    await s.tell(() => s.now.change('abc'));
    fake.world.broken = true;
    await s.tell(() => s.now.send());
    expect(s.now).toMatchObject({ text: 'abc', error: 'Can’t reach Bedroom Samsung', busy: false });
    fake.world.broken = false;
    await s.tell(() => s.now.send());
    expect(s.now).toMatchObject({ text: '', error: null });
    await s.end();
  });
});

describe('Open an app', () => {
  it('the TV’s own list or the popular one; not opened = a toast, opened = close', async () => {
    fake.world.apps = [{ id: '1', name: 'Netflix' }];
    const tab = await run(useRemoteTab);
    await pairWith(SAMSUNG);
    const s = await run(() => useTvApps('Bedroom Samsung'));
    expect(s.now).toMatchObject({ apps: [{ name: 'Netflix' }], note: 'Apps on this TV', error: null });
    fake.world.opens = false;
    await s.tell(async () => expect(await s.now.open(s.now.apps![0]!)).toBe(false));
    expect(mockToast).toHaveBeenCalledWith('Couldn’t open Netflix. It may not be on this TV.');
    fake.world.opens = true;
    await s.tell(async () => expect(await s.now.open(s.now.apps![0]!)).toBe(true));
    expect(s.now.opening).toBeNull();
    await s.end();

    fake.world.broken = true;
    const lost = await run(() => useTvApps('Bedroom Samsung'));
    expect(lost.now).toMatchObject({ apps: null, error: 'Can’t reach Bedroom Samsung' });
    fake.world.broken = false;
    await lost.tell(() => lost.now.reload());
    expect(lost.now).toMatchObject({ apps: [{ name: 'Netflix' }], error: null });
    await lost.end();
    await tab.end();
  });
  it('tiles: a letter and a steady colour', () => {
    expect(['Disney+', '  épisode', '3SAT', '+'].map(appLetter)).toEqual(['D', 'É', '3', '?']);
    expect(appColour('Netflix', 6)).toBe(appColour('Netflix', 6));
    expect(appColour('Plex', 6)).toBeLessThan(6);
  });
});

it('Channel number: goes out digit by digit with "Enter", one wrong digit can be taken back', async () => {
  const s = await run(() => (useRemoteTab(), useChannelNumber('Bedroom Samsung')));
  await pairWith(SAMSUNG);
  await s.tell(() => [1, 0, 7].forEach((d) => s.now.digit(d)));
  await s.tell(() => s.now.deleteOne());
  await s.tell(() => s.now.digit(5));
  expect([s.now.number, heard()]).toEqual(['105', []]);
  await s.tell(() => s.now.enter());
  expect([s.now.number, heard()]).toEqual(['', ['num1', 'num0', 'num5', 'ok']]);
  await s.tell(() => [1, 2, 3, 4, 5].forEach((d) => s.now.digit(d)));
  expect(s.now.number).toBe('1234');
  fake.world.broken = true;
  await s.tell(() => s.now.enter());
  expect([s.now.number, mockToast.mock.calls]).toEqual(['1234', [['Can’t reach Bedroom Samsung']]]);
  await s.end();
});
