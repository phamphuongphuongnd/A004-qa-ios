/** Messages between session.ts (phone) and page.ts (TV browser), as JSON over FileServer.openPage. */
import type { MediaKind } from '@/media/types';

import type { PlayerState, SubtitleStyle, TargetErrorCode } from '../types';

type Degrees = 0 | 90 | 180 | 270;

export interface PageItem {
  /** New for every load, also of the same file. */
  id: number;
  kind: MediaKind;
  url: string;
  title: string;
  subtitle?: string;
  /** Cover of a song. */
  poster?: string;
  startMs: number;
  durationMs?: number;
  paused: boolean;
  rotation: Degrees;
  caption?: { url: string; style: SubtitleStyle };
}

export type PhoneOrder =
  /** Everything at once, each time a page connects: one that was reloaded goes on where it was. */
  | { t: 'state'; item: PageItem | null; volume: number; muted: boolean }
  | { t: 'load'; item: PageItem }
  | { t: 'play' | 'pause' | 'stop' | 'ping' | 'end' }
  | { t: 'seek'; ms: number }
  | { t: 'volume'; volume: number }
  | { t: 'muted'; muted: boolean }
  | { t: 'style'; style: SubtitleStyle }
  | { t: 'rotate'; degrees: Degrees }
  /** The window with this id was replaced by a newer one of the same device: it must not come back. */
  | { t: 'replaced'; page: string };
/** `n` grows by one per message; the page says which was the last one it acted on. */
export type PhoneMessage = PhoneOrder & { n: number };

export interface PageReport {
  /** `hello` = the first one after every (re)connection. */
  t: 'hello' | 'now';
  /** Random, new for every time the page is loaded. */
  page: string;
  /** This page never connected before. */
  fresh: boolean;
  /** Counts the reports of this page. */
  k: number;
  /** Last message acted on. */
  n: number;
  /** Item it talks about, 0 = none. */
  id: number;
  player: PlayerState;
  ms: number;
  dur?: number;
  volume: number;
  canVolume: boolean;
  muted: boolean;
  /** The browser wants one press of OK before it plays sound. */
  blocked: boolean;
  error?: TargetErrorCode;
}

const PLAYERS: readonly string[] = ['idle', 'loading', 'playing', 'paused', 'buffering', 'finished', 'failed'] satisfies PlayerState[];
const ERRORS: readonly string[] = ['unsupported', 'fetchFailed'] satisfies TargetErrorCode[];
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Anybody on the Wi-Fi who knows the address can post here: nothing is believed unless it looks right. */
export function readReport(message: unknown): PageReport | null {
  const m = message as Partial<PageReport> | null;
  if (!m || typeof m !== 'object' || (m.t !== 'hello' && m.t !== 'now')) return null;
  if (typeof m.page !== 'string' || !isNumber(m.k) || !isNumber(m.n) || !isNumber(m.id) || !isNumber(m.ms)) return null;
  if (!PLAYERS.includes(m.player as string)) return null;
  return {
    t: m.t,
    page: m.page,
    fresh: m.fresh === true,
    k: m.k,
    n: m.n,
    id: m.id,
    player: m.player!,
    ms: Math.max(0, m.ms),
    dur: isNumber(m.dur) && m.dur > 0 ? m.dur : undefined,
    volume: isNumber(m.volume) ? Math.min(1, Math.max(0, m.volume)) : 1,
    canVolume: m.canVolume !== false,
    muted: m.muted === true,
    blocked: m.blocked === true,
    error: ERRORS.includes(m.error as string) ? m.error : undefined,
  };
}
