/** The steps of "Test my TV" (S-22, product.md §5) without any drawing: what is asked, in which order, what the answers make. */
import type { TestResult } from '@/db';

export type TestKind = 'photo' | 'video' | 'audio';
export type TestState =
  | { at: 'intro' }
  | { at: 'sending'; n: number; answers: readonly (boolean | null)[] }
  | { at: 'asking'; n: number; answers: readonly (boolean | null)[] }
  | { at: 'result'; answers: readonly (boolean | null)[]; stopped: boolean };

/** AirPlay takes no photos (§5 S-22): two steps. */
export const stepsFor = (airplay: boolean): readonly TestKind[] => (airplay ? ['video', 'audio'] : ['photo', 'video', 'audio']);

export type TestEvent =
  | { type: 'start' }
  | { type: 'sent'; ok: boolean }
  | { type: 'answer'; yes: boolean }
  | { type: 'stop' };

/** A step that could not even be sent counts as "doesn't work" and the test goes on to the next. */
export function nextState(s: TestState, e: TestEvent, total: number): TestState {
  switch (e.type) {
    case 'start':
      return { at: 'sending', n: 0, answers: [] };
    case 'stop':
      return s.at === 'result' || s.at === 'intro' ? s : { at: 'result', answers: s.answers, stopped: true };
    case 'sent': {
      if (s.at !== 'sending') return s;
      if (e.ok) return { at: 'asking', n: s.n, answers: s.answers };
      return advance(s.n, [...s.answers, false], total);
    }
    case 'answer':
      return s.at === 'asking' ? advance(s.n, [...s.answers, e.yes], total) : s;
  }
}
const advance = (n: number, answers: (boolean | null)[], total: number): TestState =>
  n + 1 >= total ? { at: 'result', answers, stopped: false } : { at: 'sending', n: n + 1, answers };

/** What is saved for the TV. A step that was not reached stays null; AirPlay never tried photos. */
export function resultOf(steps: readonly TestKind[], answers: readonly (boolean | null)[], at: number): TestResult {
  const of = (k: TestKind) => {
    const i = steps.indexOf(k);
    return i < 0 ? null : (answers[i] ?? null);
  };
  return { photo: of('photo'), video: of('video'), audio: of('audio'), at };
}

/** "Copy result": plain lines, to paste into a message. */
export const resultText = (tv: string, tested: string, lines: readonly string[]): string => [tv, tested, ...lines].join('\n');
