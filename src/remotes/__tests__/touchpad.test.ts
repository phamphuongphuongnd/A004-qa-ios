import { touchpad, TOUCHPAD_IDLE, type Finger, type TouchpadState } from '../touchpad';

/** Finger path → what the TV gets, as short words. */
function run(...fingers: Finger[]): string[] {
  let state: TouchpadState = TOUCHPAD_IDLE;
  const out: string[] = [];
  for (const f of fingers) {
    const r = touchpad(state, f);
    state = r.state;
    for (const a of r.actions) out.push(a.type === 'release' ? 'release' : `${a.type} ${a.key}`);
  }
  return out;
}
const down = (x = 0, y = 0, at = 0): Finger => ({ type: 'down', x, y, at });
const move = (x: number, y: number, at = 50): Finger => ({ type: 'move', x, y, at });
const up = (x: number, y: number, at = 100): Finger => ({ type: 'up', x, y, at });
/** Small steps, as a real finger gives. */
const line = (x0: number, y0: number, x1: number, y1: number, steps = 20): Finger[] =>
  Array.from({ length: steps }, (_, i) => move(x0 + ((x1 - x0) * (i + 1)) / steps, y0 + ((y1 - y0) * (i + 1)) / steps));

describe('touchpad', () => {
  it('a tap is OK, also when the finger trembles', () => {
    expect(run(down(), up(0, 0))).toEqual(['press ok']);
    expect(run(down(), move(5, 4), move(-4, 3), up(3, 3))).toEqual(['press ok']);
  });
  it('a long press and a small slip are nothing', () => {
    expect(run(down(), up(0, 0, 900))).toEqual([]);
    expect(run(down(), move(18, 0), move(2, 0), up(2, 0))).toEqual([]);
  });
  it.each([['right', 80, 10], ['left', -80, 10], ['down', 10, 80], ['up', -10, -80]])('a swipe %s is one held arrow until the finger leaves', (key, x, y) => {
    expect(run(down(), ...line(0, 0, x, y), up(x, y))).toEqual([`hold ${key}`, 'release']);
    expect(run(down(), ...line(0, 0, x * 5, y * 5, 200), up(x * 5, y * 5))).toEqual([`hold ${key}`, 'release']);
  });
  it('a flick without a single "move" still counts', () => {
    expect(run(down(), up(60, 0, 40))).toEqual(['hold right', 'release']);
  });
  it('turning back and turning a corner change the arrow without lifting', () => {
    expect(run(down(), ...line(0, 0, 100, 0), ...line(100, 0, 40, 0), up(40, 0))).toEqual(['hold right', 'release', 'hold left', 'release']);
    expect(run(down(), ...line(0, 0, 100, 0), ...line(100, 0, 110, 90, 60), up(110, 90))).toEqual(['hold right', 'release', 'hold down', 'release']);
  });
  it('a slanted swipe keeps its direction', () => {
    expect(run(down(), ...line(0, 0, 200, 120, 80), up(200, 120))).toEqual(['hold right', 'release']);
  });
  it('a lost finger never leaves a key held', () => {
    expect(run(down(), ...line(0, 0, 80, 0), { type: 'cancel' })).toEqual(['hold right', 'release']);
    expect(run(down(), ...line(0, 0, 80, 0), down(5, 5))).toEqual(['hold right', 'release']);
    expect(run({ type: 'cancel' }, move(50, 50), up(50, 50))).toEqual([]);
  });
});
