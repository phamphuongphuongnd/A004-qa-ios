/** "Resume where you left off" (§3.8b) and the rotation chosen per file (§3.4). When to save: src/state/resumeRule.ts. */
import { rawGet, rawRows, rawRun, rawValue } from '../raw';
import type { AppDb } from '../types';
import { inTx } from './common';

/** Old films nobody finishes must not pile up for years. */
export const RESUME_LIMIT = 1000;

export interface ResumePosition {
  positionMs: number;
  durationMs: number;
}

export function getResume(db: AppDb, itemKey: string): ResumePosition | null {
  return rawGet(db, 'select position_ms, duration_ms from resume_positions where item_key = ?', [itemKey], (r) => ({
    positionMs: r.position_ms as number,
    durationMs: r.duration_ms as number,
  }));
}

/** Part seen (0…1) by item key: the thin bar under the picture of a card (S-29). */
export function resumeProgress(db: AppDb): Map<string, number> {
  const rows = rawRows<{ item_key: string; p: number }>(db, 'select item_key, position_ms * 1.0 / duration_ms as p from resume_positions');
  return new Map(rows.map((r) => [r.item_key, r.p]));
}

export function saveResume(db: AppDb, itemKey: string, p: ResumePosition, now: number): void {
  rawRun(
    db,
    `insert into resume_positions (item_key, position_ms, duration_ms, updated_at) values (?, ?, ?, ?)
     on conflict (item_key) do update set position_ms = excluded.position_ms, duration_ms = excluded.duration_ms, updated_at = excluded.updated_at`,
    [itemKey, Math.round(p.positionMs), Math.round(p.durationMs), now],
  );
}

export function clearResume(db: AppDb, itemKey: string): void {
  rawRun(db, 'delete from resume_positions where item_key = ?', [itemKey]);
}

/** Call once at start-up. */
export function trimResume(db: AppDb): void {
  inTx(db, (tx) => {
    if (Number(rawValue<number>(tx, 'select count(*) from resume_positions')) <= RESUME_LIMIT) return;
    rawRun(tx, 'delete from resume_positions where item_key in (select item_key from resume_positions order by updated_at desc, rowid desc limit -1 offset ?)', [RESUME_LIMIT]);
  });
}

export type Rotation = 0 | 90 | 180 | 270;

export function getRotation(db: AppDb, itemKey: string): Rotation {
  return (rawValue<Rotation>(db, 'select degrees from rotations where item_key = ?', [itemKey]) ?? 0) as Rotation;
}
export function setRotation(db: AppDb, itemKey: string, degrees: Rotation): void {
  if (degrees === 0) rawRun(db, 'delete from rotations where item_key = ?', [itemKey]);
  else rawRun(db, 'insert into rotations (item_key, degrees) values (?, ?) on conflict (item_key) do update set degrees = excluded.degrees', [itemKey, degrees]);
}
