/** S-07 "Media servers" without a look: looks for DLNA servers for 10 seconds, on opening and on every refresh. */
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { lanNetwork } from '@/net';
import { mediaServers, type MediaServer } from '@/sources/mediaServer';
import type { Availability } from '@/targets/types';

export const SEARCH_MS = 10_000;

/** What `useServers` needs of the sources: a fake one in tests. */
export interface ServerSource extends Pick<typeof mediaServers, 'availability' | 'discover'> {
  /** Wi-Fi went or came. */
  onWifi?(changed: (connected: boolean) => void): () => void;
}
const phone: ServerSource = {
  availability: () => mediaServers.availability(),
  discover: (found, signal) => mediaServers.discover(found, signal),
  onWifi: (changed) => lanNetwork().onWifiChange((w) => changed(w.connected)),
};

export interface ServerLine {
  server: MediaServer;
  /** Answered this search. Once the search is over, a server seen before that did not is "Offline". */
  online: boolean;
}
interface Search {
  searching: boolean;
  /** Why nothing can be found (E-01, no permission); `ready` = nothing is in the way, null = not known yet. */
  availability: Availability | null;
  /** Ids of those that answered. */
  found: readonly string[];
}

/** Servers seen since the app was started. */
const known = new Map<string, MediaServer>();
export const forgetServers = () => known.clear();
export const serverOf = (id: string): MediaServer | null => known.get(id) ?? null;

const START: Search = { searching: true, availability: null, found: [] };
const byName = (a: ServerLine, b: ServerLine) => a.server.name.localeCompare(b.server.name, undefined, { numeric: true, sensitivity: 'base' });

/** One search. Returns what ends it early; nothing is shown after that. */
function look(source: ServerSource, show: (next: (before: Search) => Search) => void): () => void {
  const stop = new AbortController();
  let left = false;
  const tell = (change: (s: Search) => Partial<Search>) => {
    if (!left) show((s) => ({ ...s, ...change(s) }));
  };
  const run = async () => {
    const availability = await source.availability().catch((): Availability => 'ready');
    if (left) return;
    tell(() => ({ availability }));
    if (availability === 'ready') {
      const timer = setTimeout(() => stop.abort(), SEARCH_MS);
      // A search the phone refuses is over, not endless.
      await source
        .discover((s) => {
          known.set(s.id, s);
          tell(({ found }) => ({ found: found.includes(s.id) ? found : [...found, s.id] }));
        }, stop.signal)
        .catch(() => undefined);
      clearTimeout(timer);
    }
    tell(() => ({ searching: false }));
  };
  void run();
  return () => {
    left = true;
    stop.abort();
  };
}

export function useServers(source: ServerSource = phone) {
  const [search, setSearch] = useState(START);
  const [round, setRound] = useState(0);
  useEffect(() => look(source, setSearch), [source, round]);
  /** Pull down, or the refresh button. */
  const refresh = useCallback(() => {
    setSearch(START);
    setRound((n) => n + 1);
  }, []);
  const { availability } = search;
  useEffect(() => source.onWifi?.((connected) => connected === (availability === 'noWifi') && refresh()), [source, availability, refresh]);
  // Back from the phone's settings. Only on the way back: asking on every change of the answer would never end.
  useEffect(() => {
    if (availability !== 'needsPermission') return;
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => sub.remove();
  }, [availability, refresh]);
  return {
    ...search,
    lines: [...known.values()].map((server): ServerLine => ({ server, online: search.found.includes(server.id) })).sort(byName),
    refresh,
  };
}
