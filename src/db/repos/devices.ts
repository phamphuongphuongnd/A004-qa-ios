/**
 * Remembered devices (product.md §3.6, S-10, S-22, S-26): one row per TV, whatever the ways to reach it. Two ways are the
 * same TV when their name AND their IP match; a way already known (same kind + id) always goes back to its own row, so a
 * new IP from the router or a rename on the TV does not create a second one. The TV's remote joins the row by IP.
 */
import type { RemoteDevice } from '@/remotes/types';
import type { TargetDevice, TargetKind } from '@/targets/types';

import { newId } from '../ids';
import { mapperOf, rawAll, rawGet, rawInsertRow, rawRows, rawRun } from '../raw';
import { devices, type TestResult } from '../schema';
import type { AppDb, DeviceRow } from '../types';
import { charCount, cleanName, inTx } from './common';
import { getSettings, setSettings } from './settings';

const mapDevice = mapperOf(devices);
export const DEVICE_NAME_MAX = 60;

/** Default way: Cast, then DLNA (§3.6). */
const KIND_ORDER: readonly TargetKind[] = ['cast', 'dlna', 'airplay', 'browser'];
export const byKindOrder = (a: TargetDevice, b: TargetDevice) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);

export const deviceName = (d: Pick<DeviceRow, 'name' | 'customName'>) => d.customName ?? d.name;

/** The way to connect: asked for → "Connect using" → Cast first. */
export function pickTarget(targets: readonly TargetDevice[], preferred?: TargetKind | null): TargetDevice | null {
  return targets.find((t) => t.kind === preferred) ?? [...targets].sort(byKindOrder)[0] ?? null;
}

const sameWay = (a: TargetDevice, b: TargetDevice) => a.kind === b.kind && a.id === b.id;
/** "airplay" and "browser" are one constant id each and have no TV name of their own: never merged by name + IP. */
const mergeable = (t: TargetDevice) => t.kind === 'cast' || t.kind === 'dlna';
const tvKey = (name: string, ip: string) => `${cleanName(name).toLowerCase()}|${ip}`;
export function isSameTv(a: TargetDevice, b: TargetDevice): boolean {
  if (sameWay(a, b)) return true;
  return mergeable(a) && mergeable(b) && !!a.ip && !!b.ip && tvKey(a.name, a.ip) === tvKey(b.name, b.ip);
}

/** New detail wins, what only the old answer had stays; one way per kind. */
export function mergeTargets(known: readonly TargetDevice[], found: readonly TargetDevice[]): TargetDevice[] {
  const byKind = new Map(known.map((t) => [t.kind, t]));
  for (const t of found) {
    const old = byKind.get(t.kind);
    const merged: TargetDevice = { ...(old && old.id === t.id ? old : null), ...t };
    byKind.set(t.kind, merged);
  }
  return [...byKind.values()].sort(byKindOrder);
}

/** Last used first; a TV only used as a remote comes too (filter on `targets.length`). */
export function listDevices(db: AppDb): DeviceRow[] {
  return rawAll(db, 'select * from devices order by last_used_at desc, rowid desc', [], mapDevice);
}

export function getDevice(db: AppDb, id: string): DeviceRow | null {
  return rawGet(db, 'select * from devices where id = ?', [id], mapDevice);
}

/** "Reconnect to Living Room TV" at the top of Library. A browser's link died with its session: never offered. */
export function lastUsedTv(db: AppDb): DeviceRow | null {
  return listDevices(db).find((d) => d.targets.some((t) => t.kind !== 'browser')) ?? null;
}

/** The row of this TV, if it is remembered. */
export function findDevice(db: AppDb, targets: readonly TargetDevice[]): DeviceRow | null {
  const rows = listDevices(db);
  return (
    rows.find((d) => d.targets.some((k) => targets.some((t) => sameWay(k, t)))) ??
    rows.find((d) => d.targets.some((k) => targets.some((t) => isSameTv(k, t)))) ??
    // Renamed here or known by its remote only: same IP and the TV's own name.
    rows.find((d) => !!d.ip && targets.some((t) => mergeable(t) && !!t.ip && tvKey(d.name, d.ip!) === tvKey(t.name, t.ip))) ??
    null
  );
}

/** A clock that was ahead left dates in the future: pull them back, or they would stay "most recent" for ever. */
function clampFuture(db: AppDb, now: number): void {
  rawRun(db, 'update devices set last_used_at = ? where last_used_at > ?', [now - 1, now]);
}

/**
 * After connecting (and for every way found of that TV): adds or updates its row and makes it the last used one.
 * Keeps the user's own name, "Connect using", test result.
 */
export function rememberDevice(db: AppDb, targets: readonly TargetDevice[], now: number): DeviceRow {
  if (!targets.length) throw new Error('rememberDevice: no target');
  return inTx(db, (tx) => {
    clampFuture(tx, now);
    const old = findDevice(tx, targets);
    const lead = [...targets].sort(byKindOrder)[0]!;
    const ip = lead.ip ?? old?.ip ?? null;
    if (!old) {
      const row = { id: newId(), name: lead.name, brand: lead.brand ?? null, model: lead.model ?? null, ip, targets: mergeTargets([], targets), lastUsedAt: now };
      rawInsertRow(tx, devices, row);
      return getDevice(tx, row.id)!;
    }
    rawRun(tx, 'update devices set name = ?, brand = ?, model = ?, ip = ?, targets = ?, last_used_at = ? where id = ?', [
      lead.name,
      lead.brand ?? old.brand,
      lead.model ?? old.model,
      ip,
      JSON.stringify(mergeTargets(old.targets, targets)),
      now,
      old.id,
    ]);
    return getDevice(tx, old.id)!;
  });
}

/** A TV paired for the remote: joins the row with the same remote id, else the same IP. */
export function rememberRemote(db: AppDb, remote: RemoteDevice, now: number): DeviceRow {
  return inTx(db, (tx) => {
    clampFuture(tx, now);
    const rows = listDevices(tx);
    const old = rows.find((d) => d.remote?.id === remote.id && d.remote.brand === remote.brand) ?? rows.find((d) => !d.remote && d.ip === remote.ip);
    if (!old) {
      const id = newId();
      rawInsertRow(tx, devices, { id, name: remote.name, brand: remote.brand, model: remote.model ?? null, ip: remote.ip, targets: [], remote, lastUsedAt: now });
      return getDevice(tx, id)!;
    }
    rawRun(tx, 'update devices set remote = ?, ip = ?, last_used_at = ? where id = ?', [JSON.stringify(remote), remote.ip, now, old.id]);
    return getDevice(tx, old.id)!;
  });
}

/** Empty = back to the TV's own name. Longer than 60 characters is cut. */
export function renameDevice(db: AppDb, id: string, name: string): void {
  const clean = cleanName(name);
  const value = charCount(clean) > DEVICE_NAME_MAX ? [...clean].slice(0, DEVICE_NAME_MAX).join('').trim() : clean;
  rawRun(db, 'update devices set custom_name = ? where id = ?', [value || null, id]);
}

/**
 * "Forget": the row with its test result and format memory (cascade). One TV can be both a cast target and a remote:
 * the S-10 menu passes 'cast', the Remote tab 'remote', Settings → Saved TVs 'all'. The caller also deletes the pairing
 * secret of `id` from secure storage, except for 'cast'.
 */
export function forgetDevice(db: AppDb, id: string, part: 'all' | 'cast' | 'remote' = 'all'): void {
  inTx(db, (tx) => {
    const d = getDevice(tx, id);
    if (!d) return;
    const keepsRemote = part === 'cast' && !!d.remote;
    const keepsCast = part === 'remote' && d.targets.length > 0;
    if (keepsRemote) {
      rawRun(tx, "update devices set targets = '[]', preferred_kind = null, test_result = null where id = ?", [id]);
      rawRun(tx, 'delete from format_memory where device_id = ?', [id]);
    } else if (keepsCast) {
      rawRun(tx, "update devices set remote = null, remote_mode = 'buttons', beta_note_hidden = 0 where id = ?", [id]);
    } else {
      rawRun(tx, 'delete from devices where id = ?', [id]);
    }
    const s = getSettings(tx);
    if (!keepsCast && s.formatWarningsOff.includes(id)) setSettings(tx, { formatWarningsOff: s.formatWarningsOff.filter((x) => x !== id) });
    if (!keepsRemote && s.currentRemoteId === id) setSettings(tx, { currentRemoteId: null });
  });
}

/** "Connect using"; null = Cast first. */
export function setPreferredKind(db: AppDb, id: string, kind: TargetKind | null): void {
  rawRun(db, 'update devices set preferred_kind = ? where id = ?', [kind, id]);
}
export function setRemoteMode(db: AppDb, id: string, mode: DeviceRow['remoteMode']): void {
  rawRun(db, 'update devices set remote_mode = ? where id = ?', [mode, id]);
}
export function hideBetaNote(db: AppDb, id: string): void {
  rawRun(db, 'update devices set beta_note_hidden = 1 where id = ?', [id]);
}
/** "Test my TV" (S-22); null clears it. */
export function saveTestResult(db: AppDb, id: string, result: TestResult | null): void {
  rawRun(db, 'update devices set test_result = ? where id = ?', [result ? JSON.stringify(result) : null, id]);
}

// ---------------------------------------------------------------- what really played (§3.4)

/** true = played on this TV, false = failed, null = never tried. */
export function formatPlayed(db: AppDb, deviceId: string, formatKey: string): boolean | null {
  return rawGet(db, 'select played from format_memory where device_id = ? and format_key = ?', [deviceId, formatKey], (r) => Number(r.played) === 1);
}

/** Every format tried on this TV, for the "!" marks of a list. */
export function formatMemoryOf(db: AppDb, deviceId: string): Map<string, boolean> {
  const rows = rawRows<{ format_key: string; played: number }>(db, 'select format_key, played from format_memory where device_id = ?', [deviceId]);
  return new Map(rows.map((r) => [r.format_key, Number(r.played) === 1]));
}

/** A success is kept: one broken file must not brand a format that did play on this TV. */
export function rememberFormat(db: AppDb, deviceId: string, formatKey: string, played: boolean, now: number): void {
  rawRun(
    db,
    `insert into format_memory (device_id, format_key, played, updated_at) select ?, ?, ?, ? where exists (select 1 from devices where id = ?)
     on conflict (device_id, format_key) do update set played = max(played, excluded.played), updated_at = excluded.updated_at`,
    [deviceId, formatKey, played ? 1 : 0, now, deviceId],
  );
}
