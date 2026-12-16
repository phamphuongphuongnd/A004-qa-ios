/**
 * Small formatters shared by the screens. Text that a person reads as words lives in src/i18n; this file only makes
 * numbers, clocks and dates. English 1.0: dates are written the American way, whatever the phone speaks.
 */

/** `12:40` · `1:04:05`. Rounded down, like a player. Negative and unknown become `0:00` / `--:--`. */
export function formatClock(ms: number | undefined | null, unknown = '--:--'): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms)) return unknown;
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** `13 h 20 min` · `4 min` · `48 s`. For a playlist's total length. */
export function formatLength(ms: number | undefined | null): string {
  if (!ms || !Number.isFinite(ms)) return '';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** `4.2 MB` · `812 KB`. */
export function formatSize(bytes: number | undefined | null): string {
  if (!bytes || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[i]}`;
}

const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** `December 2026`, for a month of photos. */
export const formatMonth = (epochMs: number): string => monthFormat.format(epochMs);

/** `Dec 15, 2026`. */
export const formatDate = (epochMs: number): string => dateFormat.format(epochMs);

/** For S-20 "Recent": grouped by day. `null` = an older date, the screen shows it in full. */
export function dayBucket(epochMs: number, now = Date.now()): 'today' | 'yesterday' | null {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const at = new Date(epochMs);
  const midnight = new Date(at);
  midnight.setHours(0, 0, 0, 0);
  const days = Math.round((start.getTime() - midnight.getTime()) / day);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return null;
}

/** `0…1`, for a bar. Unknown length stays 0. */
export function fraction(positionMs: number, durationMs: number | undefined): number {
  if (!durationMs || durationMs <= 0) return 0;
  return Math.max(0, Math.min(1, positionMs / durationMs));
}

/** Under a name in a list: `Home NAS · 48:05` · `The Pines · 4:07`. */
export function subtitleOf(item: { folder?: string; artist?: string; durationMs?: number; kind?: string }): string {
  const left = item.kind === 'audio' ? (item.artist ?? item.folder) : item.folder;
  return [left, item.durationMs ? formatClock(item.durationMs) : ''].filter(Boolean).join(' · ');
}
