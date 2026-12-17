/** The 10-second look behind S-10. */
import type { WifiState } from '@/net/types';
import type { Availability, TargetDevice, TargetKind, TargetProvider } from '@/targets/types';

import { parseIp } from '../devices';
import { ROUND_MS, TvSearch } from '../search';

jest.mock('@/db', () => ({ db: {}, listDevices: () => [] }));
jest.mock('@/targets/cast', () => ({ castProvider: null }));
jest.mock('@/targets/dlna', () => ({ dlnaProvider: null }));

const device = (kind: TargetKind, id: string, more: Partial<TargetDevice> = {}): TargetDevice => ({ kind, id, name: `TV ${id}`, ...more });

/** A provider that hears from its TVs when the test says so. */
function provider(kind: TargetKind, can: Availability | 'hangs' = 'ready') {
  const p = {
    kind,
    can,
    tell: (_: TargetDevice) => {},
    signal: null as AbortSignal | null,
    known: [] as readonly TargetDevice[],
    rounds: 0,
    availability: () => (p.can === 'hangs' ? new Promise<Availability>(() => {}) : Promise.resolve(p.can)),
    discover(onFound: (d: TargetDevice) => void, signal: AbortSignal, known: readonly TargetDevice[] = []) {
      Object.assign(p, { tell: onFound, signal, known, rounds: p.rounds + 1 });
      return new Promise<void>((r) => signal.addEventListener('abort', () => r()));
    },
    connect: () => Promise.reject(new Error('not here')),
  };
  return p;
}
function make(...providers: ReturnType<typeof provider>[]) {
  const net = { wifi: { connected: true } as WifiState, change: (_: WifiState) => {}, off: 0 };
  const search = new TvSearch({
    providers: providers as unknown as TargetProvider[],
    network: { wifi: async () => net.wifi, onWifiChange: (l) => ((net.change = l), () => void net.off++) },
    known: () => [device('dlna', 'old')],
  });
  return { search, net };
}
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('looks for 10 s with every provider, shows each TV as it answers, asks the remembered ones', async () => {
  const cast = provider('cast');
  const dlna = provider('dlna');
  const { search } = make(cast, dlna);
  search.open();
  await pass(0);
  expect(search.get()).toMatchObject({ searching: true, searched: false, wifi: true });
  expect(dlna.known.map((d) => d.id)).toEqual(['old']);
  cast.tell(device('cast', '1'));
  dlna.tell(device('dlna', '2'));
  cast.tell(device('cast', '1', { model: 'Chromecast' }));
  expect(search.get().found).toEqual([device('cast', '1', { model: 'Chromecast' }), device('dlna', '2')]);
  await pass(ROUND_MS);
  expect(search.get()).toMatchObject({ searching: false, searched: true });
  expect(cast.signal!.aborted && dlna.signal!.aborted).toBe(true);
});

it('a TV that was switched off is gone after the next look, not during it', async () => {
  const cast = provider('cast');
  const { search } = make(cast);
  search.open();
  await pass(0);
  cast.tell(device('cast', '1'));
  await pass(ROUND_MS);
  void search.search();
  await pass(0);
  expect(search.get().found).toHaveLength(1);
  await pass(ROUND_MS);
  expect(search.get().found).toHaveLength(0);
});

it('no Wi-Fi: says so at once, and looks by itself when it is back', async () => {
  const cast = provider('cast');
  const { search, net } = make(cast);
  net.wifi = { connected: false };
  search.open();
  await pass(0);
  expect(search.get()).toMatchObject({ wifi: false, searching: false, searched: false });
  expect(cast.rounds).toBe(0);
  net.wifi = { connected: true };
  net.change(net.wifi);
  await pass(0);
  expect(search.get()).toMatchObject({ wifi: true, searching: true });
  net.change({ connected: false });
  expect(search.get()).toMatchObject({ wifi: false, searching: false, found: [] });
  expect(cast.signal!.aborted).toBe(true);
});

it('public Wi-Fi: told at once or a moment later, without a new look', async () => {
  const cast = provider('cast');
  const { search, net } = make(cast);
  search.open();
  await pass(0);
  expect(search.get().openWifi).toBe(false); // not known = not said
  net.change({ connected: true, open: true });
  expect(search.get().openWifi).toBe(true);
  expect(cast.rounds).toBe(1);
  net.change({ connected: true, open: false });
  expect(search.get().openWifi).toBe(false);
});

it('a refused permission is said at once, and never as "No TVs found"', async () => {
  const { search } = make(provider('cast', 'needsPermission'), provider('dlna', 'needsPermission'));
  search.open();
  await pass(0);
  expect(search.get()).toMatchObject({ refused: true, searching: false });
});

it('allowed in the settings meanwhile: the list is back at once', async () => {
  const cast = provider('cast', 'needsPermission');
  const { search } = make(cast);
  search.open();
  await pass(0);
  cast.can = 'ready';
  void search.search();
  await pass(0);
  expect(search.get()).toMatchObject({ refused: false, searching: true });
});

it('without Google Play services DLNA still works; a provider that hangs stops nobody', async () => {
  const dlna = provider('dlna');
  const { search } = make(provider('cast', 'notOnThisPhone'), dlna);
  search.open();
  await pass(0);
  dlna.tell(device('dlna', '2'));
  expect(search.get()).toMatchObject({ noGoogleCast: true, searching: true });
  expect(search.get().found).toHaveLength(1);

  const other = provider('dlna');
  const second = make(provider('cast', 'hangs'), other);
  second.search.open();
  await pass(0);
  other.tell(device('dlna', '3'));
  await pass(ROUND_MS);
  expect(second.search.get()).toMatchObject({ searching: false, searched: true });
  expect(second.search.get().found).toHaveLength(1);
});

it('closed: nothing looks any more and late answers are not heard', async () => {
  const cast = provider('cast');
  const { search, net } = make(cast);
  search.open();
  await pass(0);
  search.close();
  expect(cast.signal!.aborted).toBe(true);
  expect(net.off).toBe(1);
  cast.tell(device('cast', '9'));
  await pass(ROUND_MS * 2);
  expect(search.get()).toMatchObject({ searching: false, searched: false, found: [] });
});

it('tapping refresh twice starts over, with one look at a time', async () => {
  const cast = provider('cast');
  const { search } = make(cast);
  search.open();
  await pass(5000);
  const first = cast.signal!;
  void search.search();
  await pass(0);
  expect(first.aborted).toBe(true);
  await pass(6000);
  expect(search.get().searching).toBe(true);
  await pass(4000);
  expect(search.get().searching).toBe(false);
});

it.each([
  ['192.168.1.30', '192.168.1.30'], [' 192,168,1,30 ', '192.168.1.30'], ['192.168.001.030', '192.168.1.30'],
  ['192.168.1', null], ['192.168.1.256', null], ['0.1.2.3', null], ['tv.local', null], ['', null], ['1.2.3.4.5', null],
])('address %p → %p', (text, ip) => expect(parseIp(text)).toBe(ip));
