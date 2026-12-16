import { pausePhoto, photoLeftMs, photoShownMs, resumePhoto, setPhotoSeconds, startPhoto } from '../photoTimer';
import { addSleep, sleepAtEnd, sleepExpired, sleepIn, sleepLeftMs, sleepWarning } from '../sleepTimer';

const MIN = 60_000;

describe('§3.3 photo timer', () => {
  it('§3.3 counts from the moment the TV has the photo; pause keeps what was shown', () => {
    let t = startPhoto(5, 1000);
    expect(photoLeftMs(t, 1000)).toBe(5000);
    expect(photoLeftMs(t, 4000)).toBe(2000);
    t = pausePhoto(t, 4000);
    expect(photoLeftMs(t, 60_000)).toBe(2000);
    expect(pausePhoto(t, 61_000)).toBe(t);
    t = resumePhoto(t, 60_000);
    expect(photoLeftMs(t, 61_500)).toBe(500);
    expect(photoLeftMs(t, 70_000)).toBe(0);
    expect(resumePhoto(t, 70_000)).toBe(t);
  });

  it('S-16 Speed while a photo is up: the time already shown counts', () => {
    const t = setPhotoSeconds(startPhoto(5, 0), 10);
    expect(photoLeftMs(t, 4000)).toBe(6000);
    expect(photoLeftMs(setPhotoSeconds(t, 3), 4000)).toBe(0);
  });

  it('§3.3 a clock that steps back never adds time', () => {
    const t = startPhoto(5, 10_000);
    expect(photoShownMs(t, 2000)).toBe(0);
    expect(photoLeftMs(t, 2000)).toBe(5000);
  });
});

describe('§3.9 sleep timer', () => {
  it('§3.9 minutes: warns in the last minute, expires at the end', () => {
    const t = sleepIn(15, 0);
    expect(sleepLeftMs(t, 5 * MIN, null)).toBe(10 * MIN);
    expect([sleepWarning(t, 14 * MIN - 1, null), sleepWarning(t, 14 * MIN, null)]).toEqual([false, true]);
    expect([sleepExpired(t, 15 * MIN - 1), sleepExpired(t, 15 * MIN), sleepLeftMs(t, 16 * MIN, null)]).toEqual([false, true, 0]);
  });

  it('§3.9 "Add 15 min" adds to what is left', () => {
    const t = addSleep(sleepIn(15, 0), 14.5 * MIN, null);
    expect(sleepLeftMs(t, 14.5 * MIN, null)).toBe(15.5 * MIN);
    expect(sleepWarning(t, 14.5 * MIN, null)).toBe(false);
  });

  it('§3.9 "End of current item": warns with 1 minute left of the item; Add 15 min makes it a plain timer', () => {
    const t = sleepAtEnd(40 * MIN);
    expect([sleepWarning(t, 0, 2 * MIN), sleepWarning(t, 0, MIN), sleepWarning(t, 0, null)]).toEqual([false, true, false]);
    expect(sleepExpired(t, 1e12)).toBe(false);
    expect(addSleep(t, 1000, MIN)).toEqual({ mode: 'minutes', endsAt: 1000 + 16 * MIN });
  });

  it('§3.9 set with less than a minute left → no wrong "Stopping in 1 minute"', () => {
    expect(sleepWarning(sleepAtEnd(30_000), 0, 20_000)).toBe(false);
  });
});
