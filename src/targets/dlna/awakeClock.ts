/** Android stops JS timers when the app is in the background without a running task, and iOS freezes the whole app. */
import { clearInterval, setInterval, type TimerHandle } from '@/platform/timers';

const BEAT_MS = 1_000;
const SLEPT_MS = 4_000;

/**
 * Time that only passes while the app is awake. A heartbeat that comes far too late means the app slept; whoever asks
 * first after waking up finds that out, because the late timers fire in no particular order.
 */
export class AwakeClock {
  private slept = 0;
  private beatAt: number;
  private readonly timer: TimerHandle;

  constructor(
    private readonly now: () => number,
    private readonly onWake: () => void,
  ) {
    this.beatAt = now();
    this.timer = setInterval(() => this.awake(), BEAT_MS);
  }

  awake(): number {
    const now = this.now();
    const gap = now - this.beatAt;
    this.beatAt = now;
    if (gap >= SLEPT_MS) {
      this.slept += gap - BEAT_MS;
      this.onWake();
    }
    return now - this.slept;
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
