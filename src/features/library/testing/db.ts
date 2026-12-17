/** `@/db` for tests of screens: an empty database in memory, the real repositories and `useLive`. */
import { makeTestDb } from '@/db/testing/testDb';
import * as devices from '@/db/repos/devices';
import * as favorites from '@/db/repos/favorites';
import * as playlists from '@/db/repos/playlists';
import * as settings from '@/db/repos/settings';
import { markTablesChanged, useLive } from '@/db/useLive';

export function testDbModule() {
  // better-sqlite3 tells nobody about a write; expo-sqlite does.
  const tell = <T extends object>(repo: T, tables: string[]): T =>
    Object.fromEntries(
      Object.entries(repo).map(([name, f]) => [
        name,
        typeof f === 'function' && /^(add|create|delete|remove|rename|set|toggle|remember|save|forget)/.test(name)
          ? (...a: unknown[]) => {
              const r = (f as (...x: unknown[]) => unknown)(...a);
              markTablesChanged(tables);
              return r;
            }
          : f,
      ]),
    ) as T;
  return {
    __esModule: true,
    db: makeTestDb(),
    useLive,
    ...tell(devices, ['devices']),
    ...tell(favorites, ['favorites']),
    ...tell(playlists, ['playlists', 'playlist_items']),
    ...tell(settings, ['settings']),
  };
}
