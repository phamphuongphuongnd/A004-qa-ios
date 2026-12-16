/** The list of S-10 (§3.6): remembered TVs first, then the ones found; one line per TV whatever the ways to reach it. */
import { byKindOrder, deviceName, isSameTv, mergeTargets } from '@/db/repos/devices';
import type { DeviceRow } from '@/db/types';
import type { TargetDevice } from '@/targets/types';

export interface TvLine {
  key: string;
  name: string;
  /** Hand all of them to `connect`. Cast first. "Cast + DLNA" = their kinds. */
  targets: TargetDevice[];
  /** Row in `devices`; null = never used. */
  device: DeviceRow | null;
  /** Answered this search. A remembered TV that did not yet shows "not found" once the search is over. */
  online: boolean;
}

export function listTvs(remembered: readonly DeviceRow[], found: readonly TargetDevice[]): { yours: TvLine[]; nearby: TvLine[] } {
  const left = new Set(found);
  const yours = remembered.filter((d) => d.targets.some((t) => t.kind !== 'browser')).map((device): TvLine => {
    const answers = found.filter((f) => left.has(f) && device.targets.some((k) => isSameTv(k, f)));
    answers.forEach((f) => left.delete(f));
    return { key: device.id, name: deviceName(device), targets: mergeTargets(device.targets, answers), device, online: answers.length > 0 };
  });
  const nearby: TvLine[] = [];
  for (const f of left) {
    const same = nearby.find((l) => l.targets.some((t) => isSameTv(t, f)));
    if (same) same.targets = [...same.targets.filter((t) => t.kind !== f.kind || t.id !== f.id), f].sort(byKindOrder);
    else nearby.push({ key: `${f.kind}:${f.id}`, name: f.name, targets: [f], device: null, online: true });
  }
  return { yours, nearby: nearby.sort((a, b) => a.name.localeCompare(b.name)) };
}
