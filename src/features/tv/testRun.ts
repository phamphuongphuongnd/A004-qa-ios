/**
 * One run of "Test my TV", without drawing: sends each thing through the normal queue, so a TV behaves as it will for the
 * person's own files, and hears from the cast controller whether it arrived. Afterwards nothing of it is left in the app.
 */
import type { CastOptions, CastSnapshot } from '@/state';
import type { MediaItem } from '@/media/types';

import { nextState, type TestEvent, type TestKind, type TestState } from './testFlow';

/** A TV that never says it has the file: counted as "doesn't work". */
export const SEND_MS = 30_000;

export interface TestRunDeps {
  cast: {
    cast(items: readonly MediaItem[], options?: CastOptions): unknown;
    clearQueue(): void;
    tryAnyway(dontAskAgain: boolean): void;
    getSnapshot(): CastSnapshot;
    subscribe(listener: () => void): () => void;
  };
  media: Record<TestKind, MediaItem>;
  steps: readonly TestKind[];
  /** Every answer is in (not after "Cancel" or a lost TV): the old result of the TV stays until then. */
  onDone: (answers: readonly (boolean | null)[]) => void;
  /** Takes the test files out of Recents. */
  forget: (key: string) => void;
}

const ARRIVED: readonly CastSnapshot['status'][] = ['playing', 'paused', 'buffering', 'finished'];

export class TestRun {
  private state: TestState = { at: 'intro' };
  /** The controller has begun with this step's file: until then `status` is still about the one before. */
  private loading = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private off: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: TestRunDeps) {}

  get = (): TestState => this.state;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  start(): void {
    this.off ??= this.deps.cast.subscribe(() => this.listen());
    this.apply({ type: 'start' });
  }
  answer(yes: boolean): void {
    this.apply({ type: 'answer', yes });
  }
  /** "Cancel", Back, the TV is gone. The TV stays connected. */
  stop(): void {
    this.apply({ type: 'stop' });
  }
  /** The screen is left. */
  dispose(): void {
    const ran = !!this.off;
    this.quiet();
    if (ran && this.state.at !== 'result') this.cleanUp();
  }

  private apply(e: TestEvent): void {
    const before = this.state;
    const next = nextState(before, e, this.deps.steps.length);
    if (next === before) return;
    this.state = next;
    clearTimeout(this.timer);
    if (next.at === 'sending') this.send(next.n);
    if (next.at === 'result') {
      this.quiet();
      this.cleanUp();
      if (!next.stopped) this.deps.onDone(next.answers);
    }
    for (const l of [...this.listeners]) l();
  }

  private send(n: number): void {
    const kind = this.deps.steps[n]!;
    this.loading = false;
    this.timer = setTimeout(() => this.apply({ type: 'sent', ok: false }), SEND_MS);
    // Round and round: it must still be there when the person looks up.
    this.deps.cast.cast([this.deps.media[kind]], kind === 'photo' ? {} : { repeat: 'one' });
  }

  private listen(): void {
    const s = this.deps.cast.getSnapshot();
    if (s.phase === 'disconnected') return this.stop();
    if (this.state.at !== 'sending') return;
    const { key } = this.deps.media[this.deps.steps[this.state.n]!];
    // "This TV may not play it" after a test that failed: that is what is being tested.
    if (s.prompt?.type === 'format' && s.prompt.item.key === key) return this.deps.cast.tryAnyway(false);
    if (s.queue.entries[s.queue.index]?.item.key !== key) return;
    if (s.status === 'loading') this.loading = true;
    else if (!this.loading) return;
    if (ARRIVED.includes(s.status)) this.apply({ type: 'sent', ok: true });
    else if (s.status === 'failed' || s.status === 'stopped') this.apply({ type: 'sent', ok: false });
  }

  private quiet(): void {
    clearTimeout(this.timer);
    this.off?.();
    this.off = null;
  }
  private cleanUp(): void {
    this.deps.cast.clearQueue();
    for (const kind of this.deps.steps) this.deps.forget(this.deps.media[kind].key);
  }
}
