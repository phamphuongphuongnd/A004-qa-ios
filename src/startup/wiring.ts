/**
 * The real parts behind the screens, put together once (docs/lanes/L1…L6 "Ghép nối"). Three moments:
 *  - `startApp()` after the migrations, before the first screen: only makes `cast()` and `remotes()` usable;
 *  - `afterFirstFrame()`: the queue of the last run, the Cast SDK's leftovers;
 *  - some seconds later: tidying up.
 * Each part loads when it is first needed and may be missing: see lazy.ts, spares.ts.
 */
import { db, getNetworkFolder, trimResume } from '@/db';
import { isStorageFull } from '@/platform/storageFull';
import { t } from '@/i18n';
import { showToast } from '@/ui/toasts';
import { createMediaPreparer } from '@/media/preparer';
import { lanHttp, lanNetwork } from '@/net';
import { playbackHost } from '@/playback';
import { initRemotes } from '@/remotes';
import { fileServer } from '@/server';
import { mediaServers } from '@/sources/mediaServer';
import { createNetworkItems } from '@/sources/networkItems';
import { smb } from '@/sources/smb';
import { cast, createMusicPlayer, initCast, systemClock, type CastDeps } from '@/state';
import { phoneAudio } from '@/state/audioEngine';
import { airPlayProvider } from '@/targets/airplay';
import { browserProvider } from '@/targets/browser';
import { castProvider } from '@/targets/cast';
import { dlnaHeaders, dlnaProvider } from '@/targets/dlna';

import { attempt, lazy, reportBroken } from './lazy';
import { noHost, noMedia, noMusic, noNetwork, noServer } from './spares';

/** Late enough not to disturb the first seconds in the app. */
const TIDY_AFTER_MS = 5000;

function castParts(): CastDeps {
  const server = lazy('server', fileServer, noServer);
  const network = lazy<CastDeps['network']>('network', lanNetwork, noNetwork);
  const media = lazy(
    'media',
    () =>
      createMediaPreparer({
        server: server(),
        ...createNetworkItems({ servers: mediaServers, smb, folder: (id) => getNetworkFolder(db, id) }),
        headersFor: (target, kind, captionUrl) => (target === 'dlna' ? dlnaHeaders(kind, captionUrl) : undefined),
      }),
    noMedia,
  );
  const music = attempt(
    'music',
    () =>
      createMusicPlayer(
        // expo-audio loads with the first song, not with the app.
        { createPlaylist: (uris) => phoneAudio.createPlaylist(uris), prepare: () => phoneAudio.prepare() },
        (e) => console.warn('[music]', e),
      ),
    noMusic,
  );
  const google = lazy('cast', () => castProvider, undefined);
  const dlna = lazy('dlna', () => dlnaProvider, undefined);
  const airplay = lazy('airplay', () => airPlayProvider, undefined);
  const browser = lazy('browser', () => browserProvider, undefined);
  return {
    db,
    clock: systemClock,
    random: Math.random,
    providers: {
      get cast() {
        return google();
      },
      get dlna() {
        return dlna();
      },
      get airplay() {
        return airplay();
      },
      get browser() {
        return browser();
      },
    },
    get server() {
      return server();
    },
    // Now, not later: it registers the headless task that keeps timers running in the background (L6).
    host: attempt('notification', playbackHost, noHost),
    media: { check: (item, signal) => media().check(item, signal), prepare: (request, signal) => media().prepare(request, signal) },
    music,
    get network() {
      return network();
    },
    onError: (where, e) => {
      // The queue, its place or a mark could not be written: say so, the person should not think it is kept (Q3c-01).
      if (isStorageFull(e)) showToast(t('storageFull'));
      console.warn(`[cast] ${where}:`, e instanceof Error ? e.message : e);
    },
  };
}

let started = false;
let drawn = false;
let remotesOn = false;

/** Never throws. The Remote tab asks this first: without modules/tvbeam-tls `useRemote` would throw. */
export const remotesReady = () => remotesOn;

export function startApp(): void {
  if (started) return;
  started = true;
  try {
    initCast(castParts());
  } catch (e) {
    reportBroken('casting', e);
  }
  remotesOn = attempt('remotes', () => !!initRemotes({ net: lanNetwork(), http: lanHttp() }), false);
}

/** Once, when the first screen is on the glass. Never connects to a TV (product.md §3.6). */
export function afterFirstFrame(): void {
  if (drawn) return;
  drawn = true;
  requestAnimationFrame(() =>
    setTimeout(() => {
      attempt('queue', () => cast().restore(), undefined);
      attempt('cast', () => void castProvider.start(), undefined);
      setTimeout(() => attempt('tidy', () => trimResume(db), undefined), TIDY_AFTER_MS);
    }, 0),
  );
}
