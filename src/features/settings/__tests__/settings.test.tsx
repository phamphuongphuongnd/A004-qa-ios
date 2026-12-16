/** S-26, S-27, S-28 without a look. */
import { readFileSync } from 'fs';
import { join } from 'path';

import pkg from '../../../../package.json';
import { addRecent, db, forgetDevice, getSettings, listDevices, listRecents, rememberDevice, rememberRemote } from '@/db';
import type { MediaItem } from '@/media/types';
import type { TargetDevice, TargetKind } from '@/targets/types';

import { run, type FakeRemotes } from '../../remote/testing/fakeRemotes';
import { PRIVACY_URL, promises } from '../about';
import { ALL_LICENSES, LIBRARIES } from '../licenses';
import { qualityChoices, themeChoices, timeChoices, useSettingsPage } from '../page';
import { forgetText, useRenameTv, useSavedTvs, usedText, waysText } from '../savedTvs';
import { useTroubles } from '../troubleshooting';

const mockPush = jest.fn();
const mockToast = jest.fn();
jest.mock('expo-sqlite', () => ({ addDatabaseChangeListener: () => ({ remove: () => undefined }) }));
jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.0.0' }));
jest.mock('@/db', () => (jest.requireActual('../../remote/testing/fakeRemotes') as Testing).fakeDb());
jest.mock('@/remotes', () => (jest.requireActual('../../remote/testing/fakeRemotes') as Testing).fakeRemotes());
jest.mock('@/startup/wiring', () => ({ remotesReady: () => true }));
jest.mock('@/services/router', () => ({ router: { push: (to: unknown) => mockPush(to) } }));
jest.mock('@/ui/toasts', () => ({ showToast: (m: string) => mockToast(m) }));

type Testing = typeof import('../../remote/testing/fakeRemotes');
const fake = jest.requireMock('@/remotes') as FakeRemotes;
const way = (kind: TargetKind, name: string, n: number) => ({ kind, id: `${kind}-${n}`, name, ip: `192.168.1.${n}` }) as TargetDevice;

beforeEach(() => {
  for (const d of listDevices(db)) forgetDevice(db, d.id);
  fake.restart();
  jest.clearAllMocks();
});
afterAll(() => fake.restart());

describe('S-26 Settings', () => {
  it('shows what is set, and a change is kept and seen at once', async () => {
    const p = await run(useSettingsPage);
    expect(p.now.shown).toEqual({ photoQuality: 'Standard', photoSeconds: '5 s', theme: 'System', savedTvs: '0 TVs' });
    expect(p.now.version).toBe('Version 1.0.0');
    await p.tell(() => {
      p.now.choose('photoQuality', 'high');
      p.now.choose('photoSeconds', 30);
      p.now.choose('theme', 'dark');
      p.now.toggle('vibrateOnTap');
    });
    expect(p.now.shown).toMatchObject({ photoQuality: 'High', photoSeconds: '30 s', theme: 'Dark' });
    expect(p.now.values).toMatchObject({ vibrateOnTap: false, warnAboutFormats: true, volumeKeysControlTv: true });
    await p.tell(() => p.now.toggle('vibrateOnTap'));
    expect(getSettings(db)).toMatchObject({ photoQuality: 'high', photoSeconds: 30, theme: 'dark', vibrateOnTap: true });
    await p.end();
  });

  it('the rows of its sheets', () => {
    expect(qualityChoices()).toEqual([
      { value: 'standard', label: 'Standard', note: 'Fits a Full HD TV. Faster.' },
      { value: 'high', label: 'High', note: 'Fits a 4K TV. Uses more Wi-Fi.' },
    ]);
    expect(timeChoices().map((c) => c.label)).toEqual(['3 s', '5 s', '10 s', '15 s', '30 s', '60 s']);
    expect(themeChoices().map((c) => c.label)).toEqual(['System', 'Light', 'Dark']);
  });

  it('"Clear recent" asks first; with nothing to clear it says so', async () => {
    const p = await run(useSettingsPage);
    await p.tell(() => p.now.clearRecent.ask());
    expect([p.now.clearRecent.asking, mockToast.mock.calls]).toEqual([false, [['Nothing here yet']]]);
    addRecent(db, { key: 'a', kind: 'photo', source: 'library', uri: 'a', name: 'a' } as MediaItem, null, 1);
    await p.tell(() => p.now.clearRecent.ask());
    expect(p.now.clearRecent.asking).toBe(true);
    await p.tell(() => p.now.clearRecent.cancel());
    expect([p.now.clearRecent.asking, listRecents(db).length]).toEqual([false, 1]);
    await p.tell(() => p.now.clearRecent.ask());
    await p.tell(() => p.now.clearRecent.confirm());
    expect([p.now.clearRecent.asking, listRecents(db)]).toEqual([false, []]);
    await p.end();
  });
});

describe('Saved TVs', () => {
  const NOON = new Date(2026, 11, 15, 12).getTime();

  it('TVs someone cast to, with the way and the day; no browser, no TV that is only a remote', async () => {
    rememberDevice(db, [way('cast', 'Living Room TV', 30), way('dlna', 'Living Room TV', 30)], NOON);
    rememberDevice(db, [way('browser', 'Web browser', 0)], NOON);
    rememberRemote(db, { id: 'r', brand: 'roku', name: 'Den Roku', ip: '192.168.1.40' }, NOON);
    const s = await run(useSavedTvs);
    expect(s.now.tvs).toMatchObject([{ name: 'Living Room TV', hasRemote: false }]);
    const row = listDevices(db).find((d) => d.name === 'Living Room TV')!;
    expect(usedText(row, NOON + 3600_000)).toBe('Cast + DLNA · Last used today');
    expect(usedText(row, NOON + 86_400_000)).toBe('Cast + DLNA · Last used yesterday');
    expect(usedText(row, NOON + 3 * 86_400_000)).toBe('Cast + DLNA · Last used Dec 15, 2026');
    expect([waysText([way('cast', 'a', 1)]), waysText([way('dlna', 'a', 1)]), waysText([way('airplay', 'a', 1)])]).toEqual(['Google Cast', 'DLNA', 'AirPlay']);
    const p = await run(useSettingsPage);
    expect(p.now.shown.savedTvs).toBe('1 TV');
    await p.end();
    await s.end();
  });

  it('"Forget this TV" asks, names the remote, then takes TV, remote and secret', async () => {
    const d = { id: 'q', brand: 'samsung', name: 'Bedroom Samsung', ip: '192.168.1.31' } as const;
    rememberDevice(db, [way('dlna', 'Bedroom Samsung', 31)], NOON);
    await fake.remotes().pair(d);
    expect(fake.world.secrets.size).toBe(1);
    const s = await run(useSavedTvs);
    await s.tell(() => s.now.forget.ask(s.now.tvs[0]!));
    expect(s.now.forget.asking).toEqual({
      title: 'Forget “Bedroom Samsung”?',
      body: 'TVBeam will remove it from this list. Nothing on the TV changes. Its remote is removed too.',
    });
    await s.tell(() => s.now.forget.cancel());
    expect([s.now.forget.asking, s.now.tvs.length]).toEqual([null, 1]);
    await s.tell(() => s.now.forget.ask(s.now.tvs[0]!));
    await s.tell(() => s.now.forget.confirm());
    expect([s.now.tvs, listDevices(db), fake.world.secrets.size, fake.remotes().getSnapshot().status]).toEqual([[], [], 0, 'none']);
    expect(forgetText(false)).toBe('TVBeam will remove it from this list. Nothing on the TV changes.');
    await s.end();
  });

  it('rename: an empty name is said under the box, a good one is kept', async () => {
    const { id } = rememberDevice(db, [way('cast', 'Living Room TV', 30)], NOON);
    const r = await run(() => useRenameTv({ id, name: 'Living Room TV' }));
    expect(r.now.value).toBe('Living Room TV');
    await r.tell(() => r.now.change('   '));
    await r.tell(() => expect(r.now.save()).toBe(false));
    expect(r.now.error).toBe('Enter a name.');
    await r.tell(() => r.now.change('Big one'));
    expect(r.now.error).toBeNull();
    await r.tell(() => expect(r.now.save()).toBe(true));
    expect(listDevices(db)[0]!.customName).toBe('Big one');
    await r.end();
  });
});

it('S-27: seven headings, one open at a time; an error can open its own', async () => {
  const a = await run(() => useTroubles());
  expect(a.now.list.map((x) => x.title)).toHaveLength(7);
  expect(a.now.list.every((x) => x.steps.length >= 2 && x.steps.every((s) => !s.startsWith('s27')))).toBe(true);
  expect(a.now.open).toBe('notFound');
  await a.tell(() => a.now.toggle('noSound'));
  expect(a.now.open).toBe('noSound');
  await a.tell(() => a.now.toggle('noSound'));
  expect(a.now.open).toBeNull();
  await a.end();
  for (const [wanted, open] of [['remote', 'remote'], ['nonsense', 'notFound']] as const) {
    const b = await run(() => useTroubles(wanted));
    expect(b.now.open).toBe(open);
    await b.end();
  }
});

describe('S-28', () => {
  it('four promises; no privacy row until the page is online', () => {
    expect(promises()).toHaveLength(4);
    expect(PRIVACY_URL === '' || /^https:\/\//.test(PRIVACY_URL)).toBe(true);
  });
  it('licences: every library of package.json, each as its own package says; smbj as in its Gradle file', () => {
    const root = join(__dirname, '../../../..');
    expect(LIBRARIES.map((l) => l.name).sort()).toEqual(Object.keys(pkg.dependencies).sort());
    for (const l of LIBRARIES) {
      const own = JSON.parse(readFileSync(join(root, 'node_modules', l.name, 'package.json'), 'utf8')) as { license?: string };
      expect(`${l.name} ${own.license}`).toBe(`${l.name} ${l.license}`);
    }
    expect(readFileSync(join(root, 'modules/tvbeam-smb/android/build.gradle'), 'utf8')).toContain('com.hierynomus:smbj');
    expect(ALL_LICENSES.at(-1)).toEqual({ name: 'Figtree', license: 'SIL Open Font License 1.1' });
  });
});
