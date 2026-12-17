/** The small signs on a card: ♥, the bar of what was seen, "now playing", and "!" when a TV might not play the file. */
import { useMemo, useSyncExternalStore } from 'react';

import { db, favoriteKeys, formatPlayed, getDevice, useLive } from '@/db';
import { resumeProgress } from '@/db/repos/resume';
import { checkFormat } from '@/media/formatCheck';
import { probeMedia } from '@/media/probe';
import type { FormatCheck, MediaItem, MediaProfile } from '@/media/types';
import { currentEntry } from '@/queue/queue';
import { checkForTv, useCast } from '@/state';

import { tappedItem } from './actions';

export interface CardSigns {
  favorites: ReadonlySet<string>;
  /** 0…1 of films left half-way. */
  seen: ReadonlyMap<string, number>;
  playing: string | null;
  /** Tapped, and its format or the rest of its list is still being read. */
  busy: string | null;
}
/** One call per screen, not per card. */
export function useCardSigns(): CardSigns {
  const favorites = useLive(() => favoriteKeys(db), [], ['favorites']);
  const seen = useLive(() => resumeProgress(db), [], ['resume_positions']);
  const playing = useCast((s) => (['idle', 'finished', 'stopped'].includes(s.status) ? null : (currentEntry(s.queue)?.item.key ?? null)));
  const checking = useCast((s) => s.checking?.key ?? null);
  const tapped = useSyncExternalStore(tappedItem.subscribe, tappedItem.get);
  const busy = checking ?? tapped;
  return useMemo(() => ({ favorites, seen, playing, busy }), [favorites, seen, playing, busy]);
}

/**
 * Reads the format of the videos and tracks that are on screen, one after the other, and remembers it. Scrolling on
 * drops what was waiting.
 */
export class FormatSigns {
  private readonly known = new Map<string, FormatCheck>();
  private readonly failed = new Set<string>();
  private waiting: MediaItem[] = [];
  private busy = false;
  private readonly listeners = new Set<() => void>();
  constructor(private readonly probe: (uri: string) => Promise<MediaProfile | null>) {}

  get = (key: string): FormatCheck | undefined => this.known.get(key);
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  /** From the list's `onViewableItemsChanged`. Network files are not read for a sign: the disk there may be asleep. */
  look(items: readonly MediaItem[]): void {
    this.waiting = items.filter((i) => i.kind !== 'photo' && !i.sourceId && !i.locked && !this.known.has(i.key) && !this.failed.has(i.key));
    if (!this.busy) void this.run();
  }
  private async run(): Promise<void> {
    this.busy = true;
    for (let item = this.waiting.shift(); item; item = this.waiting.shift()) {
      try {
        this.known.set(item.key, checkFormat(item.kind, await this.probe(item.uri)));
        if (this.known.size > KNOWN_MAX) this.known.delete(this.known.keys().next().value!);
        this.listeners.forEach((l) => l());
      } catch {
        this.failed.add(item.key); // gone or not readable now: no sign; a tap says why
      }
    }
    this.busy = false;
  }
}
const KNOWN_MAX = 2000;

export const formatSigns = new FormatSigns(probeMedia);

/** "!" on one card. With a TV, what it really played before counts more than the table. */
export function useMightNotPlay(item: MediaItem): boolean {
  const check = useSyncExternalStore(formatSigns.subscribe, () => formatSigns.get(item.key));
  const tv = useCast((s) => s.tv?.deviceId ?? null);
  return useLive(
    () => !!check && (tv ? checkForTv(check, formatPlayed(db, tv, check.formatKey), getDevice(db, tv)?.testResult ?? null, item) : check).verdict !== 'good',
    [check, tv, item],
    ['format_memory', 'devices'],
  );
}
