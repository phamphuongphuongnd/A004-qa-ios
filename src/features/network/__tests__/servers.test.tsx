import { act, useEffect } from 'react';
import { AppState } from 'react-native';

import type { MediaServer } from '@/sources/mediaServer';
import type { Availability } from '@/targets/types';
import { draw } from '@/ui/testing';

import { forgetServers, SEARCH_MS, useServers, type ServerSource } from '../servers';

jest.mock('@/sources/mediaServer', () => ({ mediaServers: {} }));
jest.mock('@/net', () => ({}));

const server = (id: string, name: string): MediaServer => ({ id, name, descriptionUrl: `http://192.0.2.1/${id}` });
let view: ReturnType<typeof useServers>;
function Probe({ source }: { source: ServerSource }) {
  const v = useServers(source);
  useEffect(() => void (view = v));
  return null;
}
const fake = (availability: Availability = 'ready') => {
  const searches: { found: (s: MediaServer) => void; signal: AbortSignal; fail: (e: Error) => void }[] = [];
  const source: ServerSource = {
    availability: async () => availability,
    discover: (found, signal) =>
      new Promise((ok, fail) => {
        searches.push({ found, signal, fail });
        signal.addEventListener('abort', () => ok());
      }),
  };
  return { source, searches };
};
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  jest.useFakeTimers();
  forgetServers();
});
afterEach(() => jest.useRealTimers());

it('shows servers by name as they answer, stops after 10 seconds, and marks one that is gone as offline', async () => {
  const { source, searches } = fake();
  const ui = await draw(<Probe source={source} />);
  await wait(0);
  expect(view).toMatchObject({ searching: true, availability: 'ready', lines: [] });
  await act(async () => {
    searches[0].found(server('b', 'NAS 10'));
    searches[0].found(server('a', 'NAS 2'));
    searches[0].found(server('a', 'NAS 2'));
  });
  expect(view.lines.map((l) => [l.server.name, l.online])).toEqual([['NAS 2', true], ['NAS 10', true]]);
  await wait(SEARCH_MS);
  expect(view.searching).toBe(false);

  await act(async () => view.refresh());
  expect(searches).toHaveLength(2);
  expect(view.searching).toBe(true);
  await act(async () => searches[0].found(server('late', 'Answer to the old search')));
  expect(view.found).toEqual([]);
  await act(async () => searches[1].found(server('a', 'NAS 2')));
  await wait(SEARCH_MS);
  expect(view.lines.find((l) => l.server.id === 'a')?.online).toBe(true);
  expect(view.lines.find((l) => l.server.id === 'b')?.online).toBe(false);

  await act(async () => view.refresh());
  await ui.unmount();
  expect(searches[2].signal.aborted).toBe(true);
});

it('kept off the network: asks again only when the app comes back from the settings', async () => {
  const off = fake('needsPermission');
  const asked = jest.spyOn(off.source, 'availability');
  const back: ((s: string) => void)[] = [];
  const app = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, f: (s: string) => void) => (back.push(f), { remove: () => void back.splice(back.indexOf(f), 1) })) as never);
  const ui = await draw(<Probe source={off.source} />);
  await wait(1_000);
  expect(asked).toHaveBeenCalledTimes(1);
  asked.mockResolvedValue('ready');
  await act(async () => [...back].forEach((f) => f('active')));
  await wait(0);
  expect(view.availability).toBe('ready');
  expect(off.searches).toHaveLength(1);
  app.mockRestore();
  await ui.unmount();
});

it('does not search without Wi-Fi, and a search the phone refuses ends', async () => {
  const off = fake('noWifi');
  const ui = await draw(<Probe source={off.source} />);
  await wait(0);
  expect(view).toMatchObject({ searching: false, availability: 'noWifi' });
  expect(off.searches).toHaveLength(0);
  const refused = fake();
  await ui.update(<Probe source={refused.source} />);
  await wait(0);
  await act(async () => refused.searches[0].fail(new Error('refused')));
  expect(view.searching).toBe(false);
});
