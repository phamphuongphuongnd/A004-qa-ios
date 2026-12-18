/** Background music of a slideshow: what was chosen, and the hand-over to the page "Choose music" (a route takes only text). */
import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';
import { canPlayOnPhone } from '@/state/musicPlayer';

export interface ChosenMusic {
  items: readonly MediaItem[];
  /** It is this playlist, in its own order. */
  playlist?: { id: string; name: string };
}
interface Request {
  chosen: ChosenMusic | null;
  done: (music: ChosenMusic | null) => void;
}
let request: Request | null = null;

/** Opens the page; `done(null)` = no music. Not called when the person goes back. */
export function chooseMusic(chosen: ChosenMusic | null, done: Request['done']): void {
  request = { chosen, done };
  router.push('/slideshow/music');
}
/** null after the system restarted the app: there is nobody to give an answer to. */
export const musicRequest = () => request;

/** What the slideshow that runs was started with, or changed to. */
let running: ChosenMusic | null = null;
export const musicChosen = () => running;
export const setMusicChosen = (m: ChosenMusic | null) => void (running = m);

/** "Morning Light" · "3 songs" · the playlist's name · "None". */
export function musicName(m: ChosenMusic | null): string {
  if (!m?.items.length) return t('player:s15.none');
  if (m.playlist) return m.playlist.name;
  return m.items.length === 1 ? m.items[0]!.name : t('counts.song', { count: m.items.length });
}

/** The tracks of a list that this phone itself can play. */
export const tracksOf = (items: readonly MediaItem[]) => items.filter((i) => i.kind === 'audio' && canPlayOnPhone(i));
