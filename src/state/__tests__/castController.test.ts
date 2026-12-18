/** The Cast session against a fake TV, rule by rule (product.md codes in the test names). */
import { formatPlayed, listDevices, saveTestResult } from '@/db/repos/devices';
import { listRecents } from '@/db/repos/recents';
import { getResume, getRotation, saveResume } from '@/db/repos/resume';
import { getSetting, getSettings, setSettings } from '@/db/repos/settings';
import type { FormatCheck } from '@/media/types';

import { MediaError } from '../ports';
import { canGoNext, playerView } from '../view';
import { APPLE, BEDROOM, list, LIVING, media, World } from '../testing/fakes';

const SEC = 1000;
const MIN = 60 * SEC;
let w: World;
beforeEach(() => {
  w = new World();
});
afterEach(() => {
  // Whatever happened, no TV ever got two playback commands at once.
  for (const s of [...w.cast.sessions, ...w.dlna.sessions, ...w.airplay.sessions]) expect(s.overlapped).toBe(false);
});
/** Connected, playing the first item. */
async function playing(names = 'a b c', kind?: 'photo' | 'video' | 'audio', durationMs?: number) {
  await w.connect();
  w.c.cast(list(names, kind, durationMs), { startIndex: 0 });
  await w.wait(500);
}
const loads = () => w.tv.log.filter((l) => l.startsWith('load:')).map((l) => l.slice(5));

describe('§3.1 session', () => {
  it('§3.1 choosing a file without a TV asks for one, then plays by itself once connected', async () => {
    expect(w.c.cast(list('a b c'), { startIndex: 1 })).toEqual({ result: 'needsTv', truncated: false });
    expect(w.s).toMatchObject({ waitingForTv: true, phase: 'disconnected', status: 'idle' });
    const r = w.c.connect([LIVING]);
    expect(w.s).toMatchObject({ phase: 'connecting', connectingTo: 'Living Room TV' });
    await w.wait(1000);
    expect(await r).toBe('connected');
    expect(w.s).toMatchObject({ phase: 'connected', status: 'playing', waitingForTv: false, tv: { name: 'Living Room TV' } });
    expect([w.now, loads()]).toEqual(['b', ['b']]);
    expect(w.s.queue.entries).toHaveLength(3);
  });

  it('§3.1 closing S-10 without choosing drops it: connecting later plays nothing', async () => {
    w.c.cast(list('a'));
    w.c.cancelConnect();
    await w.connect();
    expect(w.s).toMatchObject({ phase: 'connected', status: 'idle', waitingForTv: false });
    expect(w.tv.log).toEqual([]);
  });

  it('§3.1 connected: a tap replaces the queue and plays at once', async () => {
    await playing('a b c');
    w.c.cast(list('x y z'), { startIndex: 2 });
    await w.wait(500);
    expect([w.now, w.s.queue.entries.length, loads()]).toEqual(['z', 3, ['a', 'z']]);
  });

  it('§3.1 another TV while casting: asks first, then same queue, same place', async () => {
    await playing('a b c');
    w.c.next();
    await w.wait(60_500);
    expect(await w.c.connect([BEDROOM])).toBe('confirmSwitch');
    expect(w.s.tv!.name).toBe('Living Room TV');
    const first = w.tv;
    const at = w.c.positionNow();
    await w.connect(BEDROOM, true);
    await w.wait(500);
    expect(first.ended).toBe(true);
    expect(w.s).toMatchObject({ phase: 'connected', status: 'playing', tv: { name: 'Bedroom Samsung' } });
    expect([w.now, loads()]).toEqual(['b', ['b']]);
    expect(Math.abs(w.tv.loads[0]!.startMs - at)).toBeLessThan(1000);
    expect(w.s.queue.entries).toHaveLength(3);
  });

  it('§3.1 switching while paused stays paused on the new TV', async () => {
    await playing();
    w.c.pause();
    await w.wait(3000);
    await w.connect(BEDROOM, true);
    await w.wait(1000);
    expect(w.s.status).toBe('paused');
    expect(w.tv.log).toEqual(['load:a', 'pause']);
  });

  it('§3.1 not casting: another TV needs no question; the same TV again changes nothing', async () => {
    await w.connect();
    expect(await w.c.connect([LIVING])).toBe('connected');
    expect(await w.connect(BEDROOM)).toBe('connected');
    expect(w.s.tv!.name).toBe('Bedroom Samsung');
  });

  it('§3.1 Stop casting: the TV stops, the queue stays, also after a restart of the app', async () => {
    await playing('a b c');
    w.c.next();
    await w.wait(90_000);
    const tv = w.tv;
    await w.c.stopCasting();
    expect(tv.ended).toBe(true);
    expect(w.s).toMatchObject({ phase: 'disconnected', tv: null, status: 'idle', problem: null });
    expect(w.s.queue.entries).toHaveLength(3);

    const again = new World(w.db);
    again.c.restore();
    expect([again.now, again.s.queue.entries.length, again.s.status]).toEqual(['b', 3, 'idle']);
    expect(again.c.positionNow()).toBeGreaterThan(85_000);
    expect(again.c.play()).toBe('needsTv');
    await again.connect();
    await again.wait(500);
    expect(again.tv.loads[0]!.startMs).toBeGreaterThan(85_000);
  });

  it('§3.8 "Stop casting" leaves nothing behind within 2 s, even when the TV does not answer', async () => {
    await playing();
    w.tv.endNever = true;
    expect(w.host.on).toBe(true);
    let done = false;
    void w.c.stopCasting().then(() => (done = true));
    expect(w.s.phase).toBe('disconnected');
    await w.wait(2000);
    expect([done, w.host.on, w.server.running, w.host.keys]).toEqual([true, false, null, null]);
    expect(w.clock.waiting).toBe(0);
  });

  it('§3.6 the TV is remembered with every way to reach it', async () => {
    void w.c.connect([LIVING, { id: 'uuid:9', kind: 'dlna', name: 'Living Room TV', ip: '192.168.1.40' }]);
    await w.wait(500);
    expect(listDevices(w.db)).toMatchObject([{ name: 'Living Room TV', targets: [{ kind: 'cast' }, { kind: 'dlna' }] }]);
  });

  describe('S-11: a TV that waits for the user to open the link', () => {
    beforeEach(() => {
      w.cast.connectTimeoutMs = null;
      w.cast.connectMs = 10 * MIN;
    });
    const wait = async () => {
      w.c.cast(list('a'));
      const r = w.c.connect([LIVING]);
      await w.wait(3 * MIN);
      expect(w.s).toMatchObject({ phase: 'connecting', problem: null });
      return { r }; // not the promise itself: `await` would wait for the TV
    };

    it('may take minutes; then what was chosen plays', async () => {
      const { r } = await wait();
      await w.wait(8 * MIN);
      expect(await r).toBe('connected');
      expect(w.s).toMatchObject({ phase: 'connected', status: 'playing' });
      expect(w.host.info?.targetKind).toBe('cast');
    });

    it('"Cancel" ends it and leaves nothing running', async () => {
      const { r } = await wait();
      w.c.cancelConnect();
      expect(await r).toBe('cancelled');
      await w.wait(1000);
      expect(w.s).toMatchObject({ phase: 'disconnected', problem: null, waitingForTv: false });
      expect([w.server.running, w.clock.waiting, w.cast.sessions.length]).toEqual([null, 0, 0]);
    });

    it('another TV instead: connects at once, the chosen file plays there', async () => {
      const { r } = await wait();
      expect(await w.connect(BEDROOM)).toBe('connected');
      expect(await r).toBe('cancelled');
      await w.wait(1000);
      expect(w.s).toMatchObject({ phase: 'connected', status: 'playing', tv: { name: 'Bedroom Samsung' } });
      expect(w.cast.sessions).toHaveLength(0);
    });

    it('Wi-Fi gone: E-01 after 30 s; a phone that needs 25 s for its address keeps waiting', async () => {
      const { r } = await wait();
      w.network.change({ connected: false });
      await w.wait(25_000);
      w.network.change({ connected: true, ip: '192.168.1.20', networkId: 'home' });
      await w.wait(MIN);
      expect(w.s.phase).toBe('connecting');
      w.network.change({ connected: false });
      await w.wait(31_000);
      expect(await r).toBe('failed');
      expect(w.s).toMatchObject({ phase: 'disconnected', problem: { code: 'E-01' } });
      await w.wait(1000);
      expect([w.server.running, w.clock.waiting]).toEqual([null, 0]);
    });

    it('another address: the old link is dead, a new one is opened', async () => {
      const { r } = await wait();
      const old = w.server.running!.baseUrl;
      w.server.ip = '192.168.7.5';
      w.network.change({ connected: true, ip: '192.168.7.5', networkId: 'guest' });
      await w.wait(1000);
      expect(w.server.running!.baseUrl).not.toBe(old);
      expect(w.s.phase).toBe('connecting');
      await w.wait(10 * MIN);
      expect(await r).toBe('connected');
      // It knows the network it is on now: the next event of the same one changes nothing.
      w.network.change({ connected: true, ip: '192.168.7.5', networkId: 'guest' });
      await w.wait(1000);
      expect(w.s).toMatchObject({ phase: 'connected', status: 'playing' });
    });

    it('asking whether it can be used still has its limit', async () => {
      w.cast.availability = () => new Promise(() => undefined);
      const r = w.c.connect([LIVING]);
      await w.wait(16_000);
      expect(await r).toBe('failed');
    });
  });

  it.each([
    ['E-05', 'refuses', () => void (w.cast.refuses = true)],
    ['E-01', 'no Wi-Fi', () => void (w.cast.ready = 'noWifi')],
    ['E-01', 'the server finds no Wi-Fi address', () => void (w.server.noWifi = true)],
    ['localNetwork', 'local network not allowed', () => void (w.cast.ready = 'needsPermission')],
    ['E-05', 'no answer', () => void (w.cast.connectMs = 1e9)],
  ])('%s cannot connect: %s; what was chosen still plays after "Try again"', async (code, _why, breakIt) => {
    breakIt();
    w.c.cast(list('a'));
    const r = w.c.connect([LIVING]);
    await w.wait(20_000);
    expect(await r).toBe('failed');
    expect(w.s).toMatchObject({ phase: 'disconnected', problem: { code, tvName: 'Living Room TV' } });
    expect(w.server.running).toBeNull();
    w.cast.refuses = w.server.noWifi = false;
    w.cast.ready = 'ready';
    w.cast.connectMs = 100;
    const again = w.c.reconnect();
    await w.wait(1000);
    expect(await again).toBe('connected');
    expect(w.s).toMatchObject({ status: 'playing', problem: null });
  });
});

describe('§3.2 queue on the TV', () => {
  it('§3.2 a video that ends is followed by the next one; after the last: "Queue finished", still connected', async () => {
    await playing('a b', 'audio', 20 * SEC);
    await w.wait(21_000);
    expect([w.now, w.s.status]).toEqual(['b', 'playing']);
    await w.wait(22_000);
    expect(w.s).toMatchObject({ status: 'finished', phase: 'connected', problem: null });
    expect(w.tv.log.at(-1)).toBe('stop');
    w.c.play(); // starts over
    await w.wait(500);
    expect([w.now, w.s.status]).toEqual(['a', 'playing']);
  });

  it('§3.2 Repeat All goes round, Repeat One plays the same one again', async () => {
    await playing('a b', 'audio', 10 * SEC);
    w.c.setRepeat('all');
    await w.wait(24_000);
    expect(loads().slice(0, 3)).toEqual(['a', 'b', 'a']);
    w.c.setRepeat('one');
    await w.wait(24_000);
    expect(new Set(loads().slice(3))).toEqual(new Set(['a']));
  });

  it('§3.2 Previous: after 3 s back to the start, before 3 s the item before', async () => {
    await playing('a b c');
    w.c.next();
    await w.wait(6000);
    w.c.previous();
    await w.wait(200);
    expect([w.now, w.tv.log.at(-1)]).toEqual(['b', 'seek:0']);
    w.c.previous();
    await w.wait(500);
    expect(w.now).toBe('a');
    w.c.previous(); // first item: its start
    await w.wait(500);
    expect([w.now, w.tv.log.at(-1)]).toEqual(['a', 'seek:0']);
  });

  it('§3.2 E-06: says so, goes on after 3 s', async () => {
    w.cast.behaviours.set('b', 'unsupported');
    await playing('a b c');
    w.c.next();
    await w.wait(1000);
    expect(w.s).toMatchObject({ status: 'failed', problem: { code: 'E-06', reason: 'unsupported', autoSkip: true, tooMany: false, item: { name: 'b' }, tvName: 'Living Room TV' } });
    expect(w.c.nextItemInMs()).toBeGreaterThan(1500);
    expect(w.c.nextItemInMs()).toBeLessThanOrEqual(3000);
    expect(playerView(w.s)).toBe('failed');
    await w.wait(2000);
    expect(w.now).toBe('b');
    await w.wait(2000);
    expect([w.now, w.s.status, w.s.problem]).toEqual(['c', 'playing', null]);
    expect(w.c.nextItemInMs()).toBeNull();
  });

  it('§3.2 three failures in a row → stops, suggests "Test my TV"; one that plays in between starts the count again', async () => {
    for (const n of ['b', 'c', 'd', 'f', 'g', 'h']) w.cast.behaviours.set(n, 'unsupported');
    await playing('a b c e d f g h i', 'audio', 8 * SEC);
    await w.wait(20_000);
    expect(w.now).toBe('e');
    await w.wait(60_000);
    expect(w.now).toBe('g');
    expect(w.s).toMatchObject({ status: 'stopped', phase: 'connected', problem: { code: 'E-06', tooMany: true, autoSkip: false } });
    expect(w.tv.log.at(-1)).toBe('stop');
  });

  it('E-06 "Try again" and "Skip" at once; the 3 s timer does not fire on top', async () => {
    w.cast.behaviours.set('a', 'failsLater');
    await playing('a b c');
    await w.wait(3000);
    expect(w.s.status).toBe('failed');
    w.cast.behaviours.delete('a');
    w.c.tryAgain();
    await w.wait(6000);
    expect([w.now, w.s.status, w.tv.loads[1]!.startMs > 0]).toEqual(['a', 'playing', true]);
    w.cast.behaviours.set('b', 'unsupported');
    w.c.next();
    await w.wait(1000);
    w.c.next();
    await w.wait(6000);
    expect([w.now, loads()]).toEqual(['c', ['a', 'a', 'b', 'c']]);
  });

  it('E-07 / E-08 the source is gone: its own code, then the next item', async () => {
    w.media.errors.set('b', new MediaError('notFound'));
    w.media.errors.set('c', new MediaError('offline'));
    await playing('a b c d');
    w.c.next();
    await w.wait(500);
    expect(w.s.problem!.code).toBe('E-08');
    await w.wait(3200);
    expect(w.s.problem!.code).toBe('E-07');
    await w.wait(4000);
    expect([w.now, w.s.status]).toEqual(['d', 'playing']);
  });

  it('S-13 removing the current item plays the next one, Undo brings it back without a jump; Clear stops the TV', async () => {
    await playing('a b c');
    const gone = w.c.removeFromQueue(w.s.queue.entries[0]!.id)!;
    await w.wait(500);
    expect([w.now, loads()]).toEqual(['b', ['a', 'b']]);
    w.c.undoRemove(gone);
    expect([w.now, w.s.queue.entries.map((e) => e.item.name).join('')]).toEqual(['b', 'abc']);
    w.c.moveInQueue(w.s.queue.entries[0]!.id, 2);
    w.c.setShuffle(true);
    w.c.setShuffle(false);
    await w.wait(500);
    expect(loads()).toEqual(['a', 'b']);
    w.c.clearQueue();
    await w.wait(500);
    expect([w.s.queue.entries.length, w.s.status, w.s.phase, w.tv.log.at(-1), w.host.on]).toEqual([0, 'idle', 'connected', 'stop', false]);
  });

  it('S-13 removing the last one while it plays finishes the queue; new items go on from there', async () => {
    await playing('a b');
    w.c.next();
    await w.wait(500);
    w.c.removeFromQueue(w.s.queue.entries[1]!.id);
    await w.wait(500);
    expect(w.s.status).toBe('finished');
    expect(w.c.addToQueue(list('x y'))).toEqual({ added: 2, dropped: 0, fit: 'all' });
    w.c.play();
    await w.wait(500);
    expect([w.now, w.s.status]).toEqual(['x', 'playing']);
  });
});

describe('what the screens read', () => {
  const locked = () => list('a b', 'audio').map((i) => ({ ...i, locked: true }));

  it('"None of these tracks can be cast": all protected, nothing changes', async () => {
    await playing('x y');
    expect(w.c.cast(locked())).toEqual({ result: 'locked', truncated: false });
    expect(w.c.cast([])).toEqual({ result: 'empty', truncated: false });
    expect(w.c.addToQueue(locked())).toEqual({ added: 0, dropped: 0, fit: 'locked' });
    await w.wait(500);
    expect([w.now, w.s.status, w.s.queue.entries.length, loads()]).toEqual(['x', 'playing', 2, ['x']]);
  });

  it('a full queue: only a part, then nothing at all', async () => {
    const [one] = list('a');
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...one!, key: `k${i}` }));
    await w.connect();
    w.c.cast(many(4999));
    await w.wait(500);
    expect(w.c.addToQueue(many(3))).toEqual({ added: 1, dropped: 2, fit: 'part' });
    expect(w.c.playNext(many(3))).toEqual({ added: 0, dropped: 3, fit: 'full' });
  });

  it('the player in one word: ready, finished, stopped on the TV, not connected', async () => {
    expect(playerView(w.s)).toBe('empty');
    w.c.cast(list('a b'));
    w.c.cancelConnect();
    await playing('a b');
    await w.c.stopCasting();
    expect(playerView(w.s)).toBe('notConnected');
    await w.connect();
    expect([playerView(w.s), w.c.playingNow()]).toEqual(['ready', null]);
    w.c.play();
    await w.wait(500);
    expect([playerView(w.s), w.c.playingNow()?.name]).toEqual(['playing', 'a']);
    w.c.pause();
    await w.wait(500);
    expect([playerView(w.s), w.c.playingNow()?.name]).toEqual(['paused', 'a']);
    w.c.play();
    await w.wait(500);
    w.tv.emit({ player: 'idle' });
    expect([playerView(w.s), w.s.phase, w.c.playingNow()]).toEqual(['stoppedOnTv', 'connected', null]);
  });

  it('"Stop casting" and a lost TV are no end of the sleep timer', async () => {
    await playing();
    w.c.setSleep(15);
    await w.c.stopCasting();
    expect(w.s.notice).toBeNull();
  });
});

describe('§3.3 slideshow', () => {
  const photos = 'p1 p2 p3';
  const start = async (o: { seconds?: number; repeat?: boolean; music?: boolean; names?: string } = {}) => {
    await w.connect();
    w.c.startSlideshow(list(o.names ?? photos, 'photo'), { seconds: o.seconds ?? 5, shuffle: false, repeat: o.repeat ?? true, music: o.music ? list('m1 m2', 'audio') : undefined, startIndex: 0 });
    await w.wait(400);
  };

  it('§3.3 the time of a photo counts from when the TV has it, not from when it was sent', async () => {
    w.cast.loadMs = 4000;
    await start();
    await w.wait(3800);
    expect([w.now, w.s.status]).toEqual(['p1', 'playing']);
    await w.wait(4700);
    expect(loads()).toEqual(['p1']);
    await w.wait(300);
    expect(loads()).toEqual(['p1', 'p2']);
  });

  it('§3.3 a TV that says "playing" but has not read the photo yet: the timer waits for it', async () => {
    w.cast.behaviours.set('p1', 'neverReads');
    await start();
    await w.wait(7000);
    expect([w.now, w.s.status]).toEqual(['p1', 'loading']);
    w.server.read(w.tv.loads[0]!.url);
    expect(w.s.status).toBe('playing');
    await w.wait(4900);
    expect(w.now).toBe('p1');
    await w.wait(600);
    expect(w.now).toBe('p2');
  });

  it('§3.3 pause stops the count and the music; resume goes on with the time left', async () => {
    await start({ music: true });
    await w.wait(3000);
    w.c.togglePlay();
    expect(w.s.status).toBe('paused');
    await w.wait(60_000);
    expect([w.now, w.music.log]).toEqual(['p1', ['start:2', 'pause']]);
    w.c.togglePlay();
    await w.wait(1500);
    expect(w.now).toBe('p1');
    await w.wait(1000);
    expect([w.now, w.music.log]).toEqual(['p2', ['start:2', 'pause', 'resume']]);
    expect(w.tv.log.every((l) => l.startsWith('load:'))).toBe(true); // a TV has nothing to pause in a photo
  });

  it('L-10: Play / Pause that reached the music session pauses and resumes the cast, also during a video', async () => {
    await start({ music: true });
    await w.wait(3000);
    w.music.press();
    expect([w.s.status, w.music.log]).toEqual(['paused', ['start:2', 'pause']]);
    await w.wait(60_000);
    expect(w.now).toBe('p1');
    w.music.press();
    expect([w.s.status, w.music.log]).toEqual(['playing', ['start:2', 'pause', 'resume']]);
    await w.connect();
    w.c.cast([media('p1', 'photo'), media('v', 'video', 60_000), media('p2', 'photo')], { startIndex: 0, slideshow: { seconds: 5, music: list('m', 'audio') } });
    await w.wait(8000);
    expect([w.now, w.s.status]).toEqual(['v', 'playing']);
    w.music.press();
    await w.wait(500);
    expect([w.now, w.s.status, w.tv.log.at(-1)]).toEqual(['v', 'paused', 'pause']);
  });

  it('§3.3 repeats by default; music ends with the slideshow when it does not', async () => {
    await start();
    await w.wait(18_000);
    expect(loads().slice(0, 4)).toEqual(['p1', 'p2', 'p3', 'p1']);
    await start({ repeat: false, music: true });
    await w.wait(20_000);
    expect([w.s.status, w.music.log]).toEqual(['finished', ['start:2', 'stop']]);
    expect(w.tv.log.at(-1)).toBe('stop');
  });

  it('S-15 the choices are remembered; S-16 Speed changes this session only', async () => {
    await start({ seconds: 10, repeat: false });
    expect(getSettings(w.db)).toMatchObject({ photoSeconds: 10, slideshowRepeat: false, slideshowShuffle: false });
    await w.wait(6000);
    w.c.setPhotoSeconds(5);
    await w.wait(500);
    expect([w.now, w.s.photoSeconds, getSettings(w.db).photoSeconds]).toEqual(['p2', 5, 10]);
  });

  it('S-16 swiping through photos during a pause stays paused', async () => {
    await start();
    w.c.pause();
    w.c.next();
    await w.wait(30_000);
    expect([w.now, w.s.status]).toEqual(['p2', 'paused']);
    w.c.previous();
    await w.wait(500);
    expect([w.now, w.s.status]).toEqual(['p1', 'paused']);
  });

  it('S-16 Rotate sends the photo again, turned, and remembers it for the file', async () => {
    await start();
    expect(w.c.rotate()).toBe('ok');
    await w.wait(500);
    expect([w.media.requests.at(-1)!.rotation, getRotation(w.db, 'library:p1'), loads()]).toEqual([90, 90, ['p1', 'p1']]);
    await playing('v');
    expect(w.c.rotate()).toBe('notSupported');
  });

  it('a single photo stays on the TV: no black screen after 5 s, no reload', async () => {
    await start({ names: 'p1', repeat: false });
    await w.wait(60_000);
    expect([w.s.status, loads()]).toEqual(['playing', ['p1']]);
    w.c.addToQueue(list('p2', 'photo'));
    await w.wait(6000);
    expect(w.now).toBe('p2');
  });

  it('§3.3 the phone clock set back an hour does not hold a photo', async () => {
    await start();
    w.clock.setBack(3_600_000);
    await w.wait(5500);
    expect(w.now).toBe('p2');
  });

  it('§3.2 photos and videos in one queue: music is silent during the video', async () => {
    await w.connect();
    w.c.cast([media('p1', 'photo'), media('v', 'video', 8000), media('p2', 'photo')], { startIndex: 0, slideshow: { seconds: 5, music: list('m', 'audio') } });
    await w.wait(6500);
    expect([w.now, w.music.log]).toEqual(['v', ['start:1', 'pause']]);
    await w.wait(9000);
    expect([w.now, w.music.log]).toEqual(['p2', ['start:1', 'pause', 'resume']]);
  });

  describe('Manual (owner decision 18/12): a photo moves on only with Previous / Next', () => {
    it('stays however long; Next and Previous move; Next on the last photo ends the slideshow and its music', async () => {
      await start({ seconds: 0, repeat: false, music: true });
      await w.wait(10 * MIN);
      expect([w.now, w.s.status, loads(), w.c.photoNow()]).toEqual(['p1', 'playing', ['p1'], { part: 1, running: false }]);
      w.c.next();
      await w.wait(MIN);
      expect([w.now, loads()]).toEqual(['p2', ['p1', 'p2']]);
      w.c.previous();
      await w.wait(MIN);
      expect(w.now).toBe('p1');
      w.c.next();
      await w.wait(500);
      w.c.next();
      await w.wait(MIN);
      expect([w.now, w.s.status, canGoNext(w.s), w.music.log]).toEqual(['p3', 'playing', true, ['start:2']]);
      expect(w.c.next()).toBe(true);
      await w.wait(500);
      expect([w.s.status, w.music.log]).toEqual(['finished', ['start:2', 'stop']]);
      expect(canGoNext(w.s)).toBe(false);
    });

    it('with Repeat, Next on the last photo goes to the first; a paused photo stays paused', async () => {
      await start({ seconds: 0 });
      for (const at of ['p2', 'p3', 'p1']) {
        w.c.next();
        await w.wait(MIN);
        expect(w.now).toBe(at);
      }
      w.c.pause();
      w.c.next();
      await w.wait(MIN);
      expect([w.now, w.s.status]).toEqual(['p2', 'paused']);
    });

    it('in a queue with a video: the video still goes on by itself at its end, the photo after it waits', async () => {
      await w.connect();
      w.c.cast([media('p1', 'photo'), media('v', 'video', 8000), media('p2', 'photo')], { startIndex: 0, slideshow: { seconds: 0, music: list('m', 'audio') } });
      await w.wait(MIN);
      expect(w.now).toBe('p1');
      w.c.next();
      await w.wait(9000);
      expect(w.now).toBe('p2');
      await w.wait(5 * MIN);
      expect([w.now, w.s.status, w.music.log]).toEqual(['p2', 'playing', ['start:1', 'pause', 'resume']]);
    });

    it('is remembered (S-15); S-16 Speed from Manual counts from the moment it is chosen, and back to Manual holds', async () => {
      await start({ seconds: 0 });
      expect(getSettings(w.db).photoSeconds).toBe(0);
      await w.wait(MIN);
      w.c.setPhotoSeconds(5);
      await w.wait(4000);
      expect(w.now).toBe('p1');
      await w.wait(1500);
      expect(w.now).toBe('p2');
      w.c.setPhotoSeconds(0);
      await w.wait(MIN);
      expect([w.now, w.s.photoSeconds, getSettings(w.db).photoSeconds]).toEqual(['p2', 0, 0]);
    });
  });
});

describe('§3.4 format warnings', () => {
  const hevc: FormatCheck = { verdict: 'mayNotPlay', reasons: ['videoCodec'], formatKey: 'mov/hevc/aac', profile: null };
  beforeEach(async () => {
    w.media.checks.set('cake', hevc);
    await w.connect();
  });

  it('§3.4 asks before sending; what was playing goes on until "Try anyway"; played once → never asked again', async () => {
    w.c.cast(list('a b'), { startIndex: 0 });
    await w.wait(500);
    w.c.cast(list('cake x'), { startIndex: 0 });
    await w.wait(500);
    expect(w.s).toMatchObject({ prompt: { type: 'format', item: { name: 'cake' }, check: { verdict: 'mayNotPlay' } }, status: 'playing' });
    expect(w.now).toBe('a');
    w.c.tryAnyway();
    await w.wait(7000);
    expect([w.now, w.s.prompt, w.s.status]).toEqual(['cake', null, 'playing']);
    expect(formatPlayed(w.db, w.s.tv!.deviceId, 'mov/hevc/aac')).toBe(true);
    w.c.cast(list('cake'));
    await w.wait(500);
    expect([w.s.prompt, w.s.status]).toEqual([null, 'playing']);
  });

  it('S-18 swiped away → nothing changes; "Skip" → the next of that list', async () => {
    w.c.cast(list('a'));
    await w.wait(500);
    w.c.cast(list('cake x'), { startIndex: 0 });
    await w.wait(100);
    w.c.dismissPrompt();
    await w.wait(500);
    expect([w.now, loads()]).toEqual(['a', ['a']]);
    w.c.cast(list('cake x'), { startIndex: 0 });
    await w.wait(100);
    w.c.skipPrompted();
    await w.wait(500);
    expect([w.now, loads()]).toEqual(['x', ['a', 'x']]);
    w.c.cast(list('cake'));
    await w.wait(100);
    w.c.skipPrompted();
    expect([w.now, w.s.prompt]).toEqual(['x', null]);
  });

  it('S-18 "Don’t ask again for this TV", and the setting "Warn about formats" off', async () => {
    w.c.cast(list('cake'));
    await w.wait(100);
    w.c.tryAnyway(true);
    await w.wait(500);
    expect(getSettings(w.db).formatWarningsOff).toEqual([w.s.tv!.deviceId]);
    w.media.checks.set('cake2', { ...hevc, formatKey: 'other' });
    w.c.cast(list('cake2'));
    await w.wait(500);
    expect([w.now, w.s.prompt]).toEqual(['cake2', null]);
    setSettings(w.db, { formatWarningsOff: [], warnAboutFormats: false });
    w.media.checks.set('cake3', { ...hevc, formatKey: 'third' });
    w.c.cast(list('cake3'));
    await w.wait(500);
    expect(w.now).toBe('cake3');
  });

  it('§3.4 failed before on this TV, or "Test my TV" said no → asks even for a good format', async () => {
    w.cast.behaviours.set('a', 'unsupported');
    w.c.cast(list('a'));
    await w.wait(1000);
    expect(formatPlayed(w.db, w.s.tv!.deviceId, 'mp4/h264/aac')).toBe(false);
    w.c.cast(list('b'));
    await w.wait(100);
    expect(w.s.prompt).toMatchObject({ type: 'format', check: { verdict: 'mayNotPlay', reasons: ['failedBefore'] } });
    w.c.dismissPrompt();
    saveTestResult(w.db, w.s.tv!.deviceId, { photo: true, video: true, audio: false, at: 1 });
    w.media.checks.set('song', { verdict: 'good', reasons: [], formatKey: 'mp3', profile: null });
    w.c.cast(list('song', 'audio'));
    await w.wait(100);
    expect(w.s.prompt).toMatchObject({ type: 'format', item: { name: 'song' } });
  });

  it('§3.4 in the queue, by itself: no question, it tries', async () => {
    w.c.cast([media('a', 'audio', 5000), media('cake'), media('c')], { startIndex: 0 });
    await w.wait(7000);
    expect([w.now, w.s.prompt, w.s.status]).toEqual(['cake', null, 'playing']);
  });

  it('§1.1 AirPlay has no photos: says why, goes on with the next item', async () => {
    await w.connect(APPLE);
    w.c.cast([media('p', 'photo'), media('v')], { startIndex: 0 });
    await w.wait(500);
    expect(w.s.problem).toMatchObject({ code: 'E-06', reason: 'kindNotSupported' });
    await w.wait(15_000); // and no E-09 for a TV that never asks our server
    expect([w.now, w.s.status, w.s.problem, w.tv.loads[0]!.url]).toEqual(['v', 'playing', null, '']);
  });
});

describe('§3.7 connection', () => {
  it('§3.7 Reconnecting…, back in time → goes on at the same place, nothing sent again', async () => {
    await playing('a');
    await w.wait(60_000);
    w.tv.emit({ connection: 'reconnecting' });
    expect(w.s).toMatchObject({ phase: 'reconnecting', status: 'playing' });
    await w.wait(50_000);
    w.tv.emit({ connection: 'connected' });
    await w.wait(2000);
    expect(w.s).toMatchObject({ phase: 'connected', status: 'playing', problem: null });
    expect(loads()).toEqual(['a']);
  });

  it('§3.7 the TV dropped the film meanwhile → sent again from the same place', async () => {
    await playing('a');
    await w.wait(60_000);
    w.tv.emit({ connection: 'reconnecting' });
    await w.wait(5000);
    w.tv.emit({ connection: 'connected', player: 'idle', positionMs: 0 });
    await w.wait(1000);
    expect(loads()).toEqual(['a', 'a']);
    expect(w.tv.loads[1]!.startMs).toBeGreaterThan(58_000);
    expect(w.s.status).toBe('playing');
  });

  it('E-04 60 s without an answer → ends, keeps queue and place; "Reconnect" goes on', async () => {
    await playing('a b');
    w.c.next();
    await w.wait(60_000);
    w.tv.emit({ connection: 'reconnecting' });
    await w.wait(59_900);
    expect(w.s.phase).toBe('reconnecting');
    await w.wait(200);
    expect(w.s).toMatchObject({ phase: 'disconnected', problem: { code: 'E-04', tvName: 'Living Room TV' } });
    expect([w.now, w.s.queue.entries.length]).toEqual(['b', 2]);
    w.c.cancelConnect(); // S-10 opened and closed
    void w.c.reconnect();
    await w.wait(1000);
    expect([w.now, w.s.status]).toEqual(['b', 'playing']);
    expect(w.tv.loads[0]!.startMs).toBeGreaterThan(57_000);
  });

  it('§3.7 a TV that comes back after more than 60 s while the app was in the background: nothing goes to it by itself', async () => {
    await w.connect();
    w.c.startSlideshow(list('p1 p2 p3', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
    await w.wait(2400);
    const first = w.tv;
    const sent = () => first.log.filter((l) => l.startsWith('load:'));
    w.tv.emit({ connection: 'reconnecting' }); // the TV is switched off
    w.clock.freeze(21 * 60_000); // the app sits in the background: no timer of it runs
    w.tv.emit({ connection: 'connected', player: 'idle' }); // the TV is on again and answers
    await w.wait(5000);
    expect([w.s.phase, w.s.problem?.code, sent()]).toEqual(['disconnected', 'E-04', ['load:p1']]);
    // Only the person sends it again.
    w.c.cancelConnect();
    void w.c.reconnect();
    await w.wait(1000);
    expect([w.s.phase, sent(), loads()]).toEqual(['connected', ['load:p1'], ['p1']]);
  });

  it('§3.7 Wi-Fi off and on, new address for the phone → file sent again from the new address', async () => {
    await playing('a');
    await w.wait(60_000);
    w.network.change({ connected: false });
    expect(w.s.phase).toBe('reconnecting');
    w.tv.emit({ player: 'playing' }); // the TV plays what it has
    expect(w.s.phase).toBe('reconnecting');
    w.server.ip = '192.168.1.99';
    w.network.change({ connected: true, ip: '192.168.1.99', networkId: 'home' });
    await w.wait(1000);
    expect([w.s.phase, w.s.status, loads().length]).toEqual(['connected', 'playing', 2]);
    expect(w.tv.loads[1]!.url).toContain('192.168.1.99');
  });

  describe('§3.7 the phone gets another address without any break', () => {
    const move = (ip: string) => {
      w.server.ip = ip;
      w.network.change({ connected: true, ip, networkId: 'home' });
    };

    it('§3.7 same place, new address, once, however often the event comes', async () => {
      await playing('a b');
      await w.wait(60_000);
      const at = w.c.positionNow();
      move('192.168.1.99');
      move('192.168.1.99');
      await w.wait(50);
      move('192.168.1.99');
      await w.wait(1000);
      expect([w.now, loads(), w.s.phase, w.s.status, w.s.problem]).toEqual(['a', ['a', 'a'], 'connected', 'playing', null]);
      expect(w.tv.loads[1]!.url).toContain('192.168.1.99');
      expect(Math.abs(w.tv.loads[1]!.startMs - at)).toBeLessThan(100);
    });

    it('§3.7 same address again → nothing is sent', async () => {
      await playing('a b');
      for (let i = 0; i < 5; i++) {
        w.network.change({ connected: true, ip: w.server.ip, networkId: 'home' });
        await w.wait(200);
      }
      w.network.change({ connected: true, networkId: 'home' });
      await w.wait(500);
      expect(w.tv.log).toEqual(['load:a']);
    });

    it('§3.7 paused stays paused', async () => {
      await playing('a');
      await w.wait(20_000);
      w.c.pause();
      await w.wait(3000);
      move('192.168.1.99');
      await w.wait(3000);
      expect([w.s.status, w.tv.log]).toEqual(['paused', ['load:a', 'pause', 'load:a', 'pause']]);
    });

    it('§3.7 a photo on the TV keeps its time and is not sent again; the next one comes from the new address', async () => {
      await w.connect();
      w.c.startSlideshow(list('p1 p2 p3', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
      await w.wait(3000);
      move('192.168.1.99');
      await w.wait(1500);
      expect([w.now, loads()]).toEqual(['p1', ['p1']]);
      await w.wait(1500);
      expect([w.now, loads()]).toEqual(['p2', ['p1', 'p2']]);
      expect(w.tv.loads[1]!.url).toContain('192.168.1.99');
    });

    it('§3.7 a photo still being sent is sent again, the same one', async () => {
      w.cast.behaviours.set('p1', 'neverReads');
      await w.connect();
      w.c.startSlideshow(list('p1 p2', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
      await w.wait(1000);
      w.cast.behaviours.delete('p1');
      move('192.168.1.99');
      await w.wait(1000);
      expect([w.now, loads(), w.s.status]).toEqual(['p1', ['p1', 'p1'], 'playing']);
    });

    it('§3.7 the TV fails on the old address just before the event: not the file’s fault, also for the last item', async () => {
      for (const names of ['a b', 'a']) {
        await playing(names);
        await w.wait(30_000);
        w.tv.emit({ player: 'failed', error: 'fetchFailed' });
        expect(w.s.status).toBe('failed');
        await w.wait(500);
        move(names === 'a' ? '192.168.1.98' : '192.168.1.99');
        await w.wait(6000);
        expect([w.now, w.s.status, w.s.problem, w.tv.loads.at(-1)!.startMs > 25_000]).toEqual(['a', 'playing', null, true]);
        await w.c.stopCasting();
      }
    });

    it('§3.7 the server has no address yet → asked again until it has one', async () => {
      await playing('a');
      await w.wait(10_000);
      w.server.noWifi = true;
      move('192.168.1.99');
      await w.wait(3500);
      expect(loads()).toEqual(['a']);
      w.server.noWifi = false;
      await w.wait(2000);
      expect([loads(), w.s.status, w.errors.filter((e) => e.startsWith('server')).length]).toEqual([['a', 'a'], 'playing', 1]);
    });

    it('§3.7 the address changes, then the TV is lost and found: still sent from the new address', async () => {
      await playing('a');
      await w.wait(10_000);
      move('192.168.1.99');
      w.tv.emit({ connection: 'reconnecting' });
      await w.wait(5000);
      w.tv.emit({ connection: 'connected' });
      await w.wait(1000);
      expect([loads(), w.s.phase, w.tv.loads[1]!.url.includes('192.168.1.99')]).toEqual([['a', 'a'], 'connected', true]);
    });

    it('§3.7 AirPlay does not read from our server: nothing happens', async () => {
      await w.connect(APPLE);
      w.c.cast(list('v'));
      await w.wait(2000);
      move('192.168.1.99');
      await w.wait(2000);
      expect([w.tv.log, w.s.status, w.server.running]).toEqual([['load:v'], 'playing', null]);
    });
  });

  it('E-03 another network → the session ends at once', async () => {
    await playing();
    w.network.change({ connected: true, networkId: 'cafe' });
    expect(w.s).toMatchObject({ phase: 'disconnected', problem: { code: 'E-03' } });
    expect(w.s.queue.entries).toHaveLength(3);
  });

  it('§3.7 taken over or stopped on the TV: said, not an error, nothing plays next', async () => {
    await playing();
    w.tv.emit({ connection: 'ended', endReason: 'takenOver' });
    expect(w.s).toMatchObject({ phase: 'disconnected', status: 'idle', problem: { code: 'takenOver' } });
    await playing();
    await w.wait(5000);
    w.tv.emit({ player: 'idle' }); // Stop on the TV's remote, still connected
    await w.wait(10_000);
    expect(w.s).toMatchObject({ phase: 'connected', status: 'stopped', problem: { code: 'takenOver', autoSkip: false } });
    expect(w.now).toBe('a');
    w.c.play();
    await w.wait(500);
    expect(w.s).toMatchObject({ status: 'playing', problem: null });
  });

  it('§3.7 a photo is not counted down while reconnecting; Next waits for the TV', async () => {
    await w.connect();
    w.c.startSlideshow(list('p1 p2 p3', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
    await w.wait(2400);
    w.tv.emit({ connection: 'reconnecting' });
    await w.wait(20_000);
    expect(w.now).toBe('p1');
    w.c.next();
    await w.wait(1000);
    expect([w.now, loads()]).toEqual(['p2', ['p1']]);
    w.tv.emit({ connection: 'connected' });
    await w.wait(500);
    expect([loads(), w.s.status]).toEqual([['p1', 'p2'], 'playing']);
  });

  it('§3.7 the connection breaks while an item is being sent: not a failure of the file', async () => {
    await playing('a b');
    w.cast.loadMs = 2000;
    w.c.next();
    await w.wait(500);
    w.tv.emit({ connection: 'reconnecting' });
    await w.wait(3000);
    expect(w.s).toMatchObject({ phase: 'reconnecting', problem: null, status: 'loading' });
    w.tv.emit({ connection: 'connected' });
    await w.wait(3000);
    expect([w.now, w.s.status, w.s.problem]).toEqual(['b', 'playing', null]);
  });

  it('E-09 "playing" but not moving for 10 s; goes away by itself when the picture comes', async () => {
    w.cast.behaviours.set('a', 'black');
    await playing('a b');
    await w.wait(8000);
    expect(w.s.problem).toBeNull();
    await w.wait(3000);
    expect(w.s).toMatchObject({ status: 'playing', problem: { code: 'E-09', item: { name: 'a' }, autoSkip: false } });
    await w.wait(10_000);
    expect(w.now).toBe('a');
    w.cast.behaviours.delete('a');
    await w.wait(1500);
    expect(w.s.problem).toBeNull();
  });

  it('E-09 the position moves but the TV never asked for the file', async () => {
    w.cast.behaviours.set('a', 'neverReads');
    await playing('a');
    await w.wait(12_000);
    expect(w.s.problem).toMatchObject({ code: 'E-09' });
  });

  it('E-09 not while paused, nor while a slow TV is still reading', async () => {
    w.cast.behaviours.set('a', 'black');
    await playing('a');
    w.c.pause();
    await w.wait(30_000);
    expect(w.s.problem).toBeNull();
    w.c.play();
    await w.wait(5000);
    for (let i = 0; i < 5; i++) {
      w.tv.emit({ player: 'buffering' });
      w.server.read(w.tv.loads[0]!.url);
      await w.wait(6000);
    }
    expect(w.s.problem).toBeNull();
    await w.wait(6000);
    expect(w.s.problem!.code).toBe('E-09');
  });

  it('no E-09 while a TV that says "playing" still reads a film heavier than the Wi-Fi (Q1-02); E-09 once it stops reading', async () => {
    w.cast.behaviours.set('a', 'black');
    await playing('a');
    for (let i = 0; i < 6; i++) {
      w.server.read(w.tv.loads[0]!.url);
      await w.wait(6000);
    }
    expect(w.s).toMatchObject({ status: 'playing', problem: null });
    await w.wait(11_000);
    expect(w.s.problem!.code).toBe('E-09');
  });

  it('no E-09 for a photo the TV asked for, though its player says "loading" at 0 for ever (Kodi, A13 18/12): the slideshow goes on', async () => {
    for (const n of ['p1', 'p2', 'p3']) w.cast.behaviours.set(n, 'kodiPhoto');
    await w.connect();
    w.c.startSlideshow(list('p1 p2 p3', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
    await w.wait(6000);
    expect([w.now, w.s.status, w.s.problem]).toEqual(['p2', 'playing', null]);
    await w.wait(MIN);
    expect([w.s.status, w.s.problem]).toEqual(['playing', null]);
    expect(loads().length).toBeGreaterThanOrEqual(12);
  });

  it('Kodi: a photo up for minutes (Manual, 60 s) has no error when its player gives up after 30 s', async () => {
    for (const n of ['p1', 'p2']) w.cast.behaviours.set(n, 'kodiPhoto');
    await w.connect();
    w.c.startSlideshow(list('p1 p2', 'photo'), { seconds: 0, shuffle: false, repeat: true, startIndex: 0 });
    await w.wait(2 * MIN);
    expect([w.now, w.s.status, w.s.problem]).toEqual(['p1', 'playing', null]);
    w.c.setPhotoSeconds(60);
    await w.wait(50_000);
    expect([w.now, w.s.problem]).toEqual(['p1', null]);
    await w.wait(15_000);
    expect([w.now, w.s.problem]).toEqual(['p2', null]);
  });

  it('E-09 a photo that never arrives does not hold the slideshow; three → stops', async () => {
    for (const n of ['p1', 'p3', 'p4', 'p5']) w.cast.behaviours.set(n, 'neverReads');
    await w.connect();
    w.c.startSlideshow(list('p1 p2 p3 p4 p5 p6', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
    await w.wait(12_000);
    expect(w.s.problem).toMatchObject({ code: 'E-09', autoSkip: true });
    await w.wait(4000);
    expect([w.now, w.s.status, w.s.problem]).toEqual(['p2', 'playing', null]);
    await w.wait(60_000);
    expect(w.now).toBe('p5');
    expect(w.s).toMatchObject({ status: 'stopped', problem: { code: 'E-09', tooMany: true } });
  });

  it('a TV that stands still at the very end and never says "finished": next item', async () => {
    await playing('a b', 'audio', 10 * SEC + 400);
    w.cast.behaviours.set('a', 'black');
    w.tv.emit({ positionMs: 10_000 });
    await w.wait(12_000);
    expect(w.now).toBe('b');
  });
});

describe('§3.8 notification and volume', () => {
  it('§3.8 the notification follows the film; its buttons work', async () => {
    await playing('a b');
    expect(w.host).toMatchObject({ on: true, starts: 1, info: { title: 'a', tvName: 'Living Room TV', playing: true, canSeek: true, hasNext: true } });
    w.host.send({ type: 'pause' });
    await w.wait(200);
    expect([w.s.status, w.host.info!.playing]).toEqual(['paused', false]);
    w.host.send({ type: 'next' });
    await w.wait(500);
    expect(w.host.info).toMatchObject({ title: 'b', hasNext: false, playing: true });
    w.host.send({ type: 'seek', positionMs: 30_000 });
    await w.wait(100);
    expect(w.tv.log.at(-1)).toBe('seek:30000');
    w.host.send({ type: 'stop' });
    await w.wait(2000);
    expect([w.s.phase, w.host.on]).toEqual(['disconnected', false]);
  });

  it('§3.8 volume buttons: 5 % a step, the TV gets the last value and no echo pulls the slider back', async () => {
    await playing();
    for (let i = 0; i < 4; i++) w.host.keys!(1);
    expect(w.s.volume).toBe(0.6);
    await w.wait(150);
    expect(w.s.volume).toBe(0.6);
    await w.wait(5000);
    expect([w.tv.volumes, w.s.volume]).toEqual([[0.45, 0.6], 0.6]);
    w.tv.emit({ volume: 0.2 }); // the TV's own remote
    expect(w.s.volume).toBe(0.2);
    setSettings(w.db, { volumeKeysControlTv: false });
    w.c.settingsChanged();
    expect(w.host.keys).toBeNull();
    await w.connect(APPLE, true);
    expect(w.s.tv!.capabilities.volume).toBe(false);
    w.c.setVolume(1);
    expect(w.tv.volumes).toEqual([]);
  });
});

describe('§3.8b resume', () => {
  it('§3.8b saved every 10 s from 1 min on, and when stopping; not for short items', async () => {
    await playing('film');
    await w.wait(50_000);
    expect(getResume(w.db, 'library:film')).toBeNull();
    await w.wait(30_000);
    const a = getResume(w.db, 'library:film')!;
    expect(a.positionMs).toBeGreaterThan(60_000);
    await w.wait(4000);
    const at = w.c.positionNow();
    await w.c.stopCasting();
    expect(Math.abs(getResume(w.db, 'library:film')!.positionMs - at)).toBeLessThan(1100);

    await playing('clip', 'video', 9 * MIN);
    await w.wait(3 * MIN);
    await w.c.stopCasting();
    expect(getResume(w.db, 'library:clip')).toBeNull();
  });

  it('§3.8b past 95 % = seen: forgotten, also when it plays to the end', async () => {
    await playing('film other', 'video', 10 * MIN);
    await w.wait(2 * MIN);
    expect(getResume(w.db, 'library:film')).not.toBeNull();
    w.c.seek(9.6 * MIN);
    await w.wait(12_000);
    expect(getResume(w.db, 'library:film')).toBeNull();
    await w.wait(20_000);
    expect(w.now).toBe('other');
    expect(getResume(w.db, 'library:film')).toBeNull();
  });

  it('S-29 asks before playing: Resume, Start over, or swiped away = not cast', async () => {
    saveResume(w.db, 'library:film', { positionMs: 760_000, durationMs: 40 * MIN }, 1);
    await w.connect();
    const ask = async () => {
      w.c.cast(list('film'));
      await w.wait(100);
      expect(w.s.prompt).toMatchObject({ type: 'resume', positionMs: 760_000 });
    };
    await ask();
    w.c.dismissPrompt();
    await w.wait(500);
    expect([w.s.status, w.tv.log]).toEqual(['idle', []]);
    await ask();
    w.c.answerResume(true);
    await w.wait(500);
    expect(w.tv.loads[0]!.startMs).toBe(760_000);
    saveResume(w.db, 'library:film', { positionMs: 760_000, durationMs: 40 * MIN }, 1);
    w.c.playEntry(w.s.queue.entries[0]!.id);
    await w.wait(100);
    w.c.answerResume(false);
    await w.wait(500);
    expect(w.tv.loads[1]!.startMs).toBe(0);
  });

  it('§3.8b no question when the queue goes on by itself, nor on a TV that cannot seek', async () => {
    saveResume(w.db, 'library:film', { positionMs: 760_000, durationMs: 40 * MIN }, 1);
    await w.connect();
    w.c.cast([media('a', 'audio', 5000), media('film')], { startIndex: 0 });
    await w.wait(7000);
    expect([w.now, w.s.prompt, w.tv.loads[1]!.startMs]).toEqual(['film', null, 0]);
    await w.c.stopCasting();
    const noSeek = new World(w.db);
    (noSeek.cast as unknown as { caps: object }).caps = { seek: false };
    await noSeek.connect();
    noSeek.c.cast(list('film'));
    await noSeek.wait(500);
    expect([noSeek.s.prompt, noSeek.s.status, noSeek.c.seek(5000)]).toEqual([null, 'playing', false]);
  });
});

describe('§3.9 sleep timer', () => {
  it('§3.9 minutes: warns with 1 minute left, then the TV stops and disconnects', async () => {
    await playing();
    w.c.setSleep(15);
    expect(w.s.sleep).toEqual({ mode: 'minutes', minutesLeft: 15, warning: false });
    await w.wait(13.9 * MIN);
    expect(w.s.sleep!.warning).toBe(false);
    await w.wait(0.2 * MIN);
    expect(w.s.sleep).toMatchObject({ minutesLeft: 1, warning: true });
    await w.wait(MIN);
    expect(w.s).toMatchObject({ phase: 'disconnected', sleep: null, problem: null, notice: 'sleepEnded' });
    w.c.clearNotice();
    expect(w.s.notice).toBeNull();
  });

  it('§3.9 "Add 15 min" and "Turn off"; a clock set back changes nothing', async () => {
    await playing();
    w.c.setSleep(15);
    w.clock.setBack(5 * 3600 * SEC);
    await w.wait(14.5 * MIN);
    w.c.addSleep();
    expect(w.s.sleep).toEqual({ mode: 'minutes', minutesLeft: 16, warning: false });
    await w.wait(15 * MIN);
    expect(w.s.phase).toBe('connected');
    w.c.setSleep(null);
    await w.wait(5 * MIN);
    expect(w.s).toMatchObject({ phase: 'connected', sleep: null });
  });

  it('§3.9 "End of current item": warns in its last minute, ends instead of playing the next one', async () => {
    await playing('a b', 'video', 3 * MIN);
    w.c.setSleep('endOfItem');
    await w.wait(1.9 * MIN);
    expect(w.s.sleep!.warning).toBe(false);
    await w.wait(0.2 * MIN);
    expect(w.s.sleep).toMatchObject({ mode: 'endOfItem', warning: true });
    const tv = w.tv;
    await w.wait(1.1 * MIN);
    expect([w.s.phase, tv.log]).toEqual(['disconnected', ['load:a']]);
  });

  it('§3.9 ends a slideshow and its music; kept when switching TV', async () => {
    await w.connect();
    w.c.startSlideshow(list('p1 p2', 'photo'), { seconds: 5, shuffle: false, repeat: true, music: list('m', 'audio') });
    await w.wait(500);
    w.c.setSleep(15);
    await w.wait(5 * MIN);
    await w.connect(BEDROOM, true);
    await w.wait(1000);
    expect([w.s.sleep!.minutesLeft, w.s.status]).toEqual([10, 'playing']);
    expect(w.music.log).toEqual(['start:1', 'pause', 'resume']);
    await w.wait(10 * MIN);
    expect([w.s.phase, w.music.log.at(-1)]).toEqual(['disconnected', 'stop']);
  });
});

describe('§3.10 Recent', () => {
  it('§3.10 a video after 5 s of playing, a photo once it is on the TV; a skipped one is not there', async () => {
    await playing('a b c');
    await w.wait(3500);
    expect(listRecents(w.db)).toEqual([]);
    w.c.seek(600_000); // a jump is not playing
    await w.wait(500);
    expect(listRecents(w.db)).toEqual([]);
    await w.wait(4000);
    expect(listRecents(w.db)).toMatchObject([{ itemKey: 'library:a', deviceName: 'Living Room TV' }]);
    w.c.next();
    await w.wait(2000);
    w.c.next();
    await w.wait(7000);
    expect(listRecents(w.db).map((r) => r.itemKey)).toEqual(['library:c', 'library:a']);
    w.cast.behaviours.set('p', 'neverReads');
    w.c.cast(list('p', 'photo'));
    await w.wait(3000);
    expect(listRecents(w.db)).toHaveLength(2);
    w.server.read(w.tv.loads.at(-1)!.url);
    expect(listRecents(w.db)[0]!.itemKey).toBe('library:p');
  });
});

describe('races: fast taps, late answers', () => {
  it('Next ×10 loads the last one only, one command at a time', async () => {
    await playing('a b c d e f g h i j k');
    for (let i = 0; i < 10; i++) w.c.next();
    expect(w.now).toBe('k');
    await w.wait(2000);
    expect(loads()).toEqual(['a', 'k']);
    expect([w.s.status, w.server.files.size]).toEqual(['playing', 1]);
  });

  it('Next ×10, 100 ms apart, on a slow TV: never two loads at once, the last one wins', async () => {
    await playing('a b c d e f g h i j k');
    w.cast.loadMs = 700;
    for (let i = 0; i < 10; i++) {
      w.c.next();
      await w.wait(100);
    }
    await w.wait(3000);
    expect([w.now, loads().at(-1), w.s.status]).toEqual(['k', 'k', 'playing']);
    expect(loads().length).toBeLessThan(5);
    expect(w.server.files.size).toBe(1); // the files of the others are not served any more
  });

  it('a late "finished" or "failed" of the item before does not touch the new one', async () => {
    await playing('a b c');
    w.cast.loadMs = 1000;
    w.c.next();
    await w.wait(300);
    w.tv.emit({ player: 'finished' });
    w.tv.emit({ player: 'failed', error: 'unsupported' });
    await w.wait(900);
    expect([w.now, w.s.status, w.s.problem]).toEqual(['b', 'playing', null]);
  });

  it('switching TV while an item loads: the old TV’s answer is dropped', async () => {
    await playing('a b');
    w.cast.loadMs = 5000;
    w.c.next();
    await w.wait(500);
    const old = w.tv;
    await w.connect(BEDROOM, true);
    await w.wait(1000);
    expect(w.s).toMatchObject({ phase: 'connected', status: 'playing', tv: { name: 'Bedroom Samsung' }, problem: null });
    expect(loads()).toEqual(['b']);
    old.emit({ connection: 'ended', endReason: 'lost' });
    old.emit({ player: 'failed', error: 'unknown' });
    await w.wait(6000);
    expect(w.s).toMatchObject({ phase: 'connected', status: 'playing', problem: null });
  });

  it('TV A, then B, then A again while still connecting: one session at the end, the others are hung up', async () => {
    w.cast.ignoresAbort = w.dlna.ignoresAbort = true;
    w.c.cast(list('a'));
    const r1 = w.c.connect([LIVING]);
    await w.wait(50);
    const r2 = w.c.connect([BEDROOM]);
    await w.wait(50);
    const r3 = w.c.connect([LIVING]);
    await w.wait(3000);
    expect(await Promise.all([r1, r2, r3])).toEqual(['cancelled', 'cancelled', 'connected']);
    expect([...w.cast.sessions, ...w.dlna.sessions].filter((s) => !s.ended)).toHaveLength(1);
    expect(w.s).toMatchObject({ phase: 'connected', tv: { name: 'Living Room TV' }, status: 'playing' });
    expect(w.server.running).not.toBeNull();
  });

  it('"Cancel" while connecting: a TV that answers late is hung up, nothing stays on', async () => {
    w.cast.ignoresAbort = true;
    w.c.cast(list('a'));
    const r = w.c.connect([LIVING]);
    await w.wait(50);
    w.c.cancelConnect();
    expect(w.s).toMatchObject({ phase: 'disconnected', waitingForTv: false });
    await w.wait(1000);
    expect([await r, w.cast.sessions[0]!.ended, w.server.running, w.s.phase]).toEqual(['cancelled', true, null, 'disconnected']);
  });

  it('Stop and connect again at once: the new session keeps its server', async () => {
    await playing('a b');
    w.tv.endNever = true;
    void w.c.stopCasting();
    void w.c.play();
    void w.c.connect([LIVING]);
    await w.wait(4000);
    expect(w.s).toMatchObject({ phase: 'connected', status: 'playing' });
    expect(w.server.running).not.toBeNull();
    expect(w.host.on).toBe(true);
  });

  it('play / pause ×7 sends the last wish, not seven commands; the old state of the TV does not flicker back', async () => {
    await playing();
    for (let i = 0; i < 7; i++) w.c.togglePlay();
    expect(w.s.status).toBe('paused');
    w.tv.emit({ player: 'playing' });
    expect(w.s.status).toBe('paused');
    await w.wait(1000);
    expect(w.s.status).toBe('paused');
    expect(w.tv.log.slice(1)).toEqual(['pause', 'pause']);
  });

  it('+10 s ×5 adds up and is sent as one or two seeks; pause while loading is kept', async () => {
    await playing();
    await w.wait(5000);
    const at = w.c.positionNow();
    for (let i = 0; i < 5; i++) w.c.seekBy(10_000);
    expect(w.c.positionNow()).toBe(at + 50_000);
    await w.wait(1500);
    expect(w.tv.log.filter((l) => l.startsWith('seek')).length).toBeLessThanOrEqual(2);
    expect(w.c.positionNow()).toBeGreaterThanOrEqual(at + 50_000);
    w.c.next();
    w.c.pause();
    await w.wait(1000);
    expect([w.now, w.s.status, w.tv.log.slice(-2)]).toEqual(['b', 'paused', ['load:b', 'pause']]);
  });

  it('paused and played again with the TV’s own remote', async () => {
    await playing();
    await w.wait(3000);
    w.tv.emit({ player: 'paused' });
    expect(w.s.status).toBe('paused');
    await w.wait(30_000);
    expect(w.s.problem).toBeNull();
    w.tv.emit({ player: 'playing' });
    expect(w.s.status).toBe('playing');
    expect(w.tv.log).toEqual(['load:a']);
  });

  it('a question still open when another file is tapped: only the last one counts', async () => {
    w.media.checks.set('x', { verdict: 'unlikely', reasons: ['container'], formatKey: 'avi', profile: null });
    await w.connect();
    w.c.cast(list('x'));
    await w.wait(100);
    expect(w.s.prompt?.item.name).toBe('x');
    w.c.cast(list('y'));
    w.c.tryAnyway(); // the old sheet, tapped as it closes
    await w.wait(500);
    expect([w.now, loads()]).toEqual(['y', ['y']]);
  });
});

describe('timers stopped in the background, then running again (Android)', () => {
  const slides = async () => {
    await w.connect();
    w.c.startSlideshow(list('p1 p2 p3 p4 p5', 'photo'), { seconds: 5, shuffle: false, repeat: true, music: list('m', 'audio'), startIndex: 0 });
    await w.wait(1500);
  };

  it('§3.3 20 minutes late: ONE photo on, one command, then the usual 5 s each', async () => {
    await slides();
    w.clock.freeze(20 * MIN);
    await w.wait(1000);
    expect([w.now, loads(), w.s.problem]).toEqual(['p2', ['p1', 'p2'], null]);
    await w.wait(3500);
    expect(w.now).toBe('p2');
    await w.wait(1500);
    expect([w.now, loads()]).toEqual(['p3', ['p1', 'p2', 'p3']]);
  });

  it('§3.9 sleep timer overdue: stops at once, no photo is sent before', async () => {
    await slides();
    w.c.setSleep(15);
    const tv = w.tv;
    w.clock.freeze(20 * MIN);
    await w.wait(0);
    await w.wait(100);
    expect([w.s.phase, w.s.sleep, tv.log, tv.ended, w.music.log.at(-1)]).toEqual(['disconnected', null, ['load:p1'], true, 'stop']);
  });

  it('§3.9 sleep timer, not overdue: the real time left', async () => {
    await slides();
    w.c.setSleep(30);
    w.clock.freeze(20 * MIN);
    await w.wait(1000);
    expect(w.s).toMatchObject({ phase: 'connected', sleep: { minutesLeft: 10, warning: false } });
  });

  it('§3.9 §3.8b during a film the TV’s messages are enough: position saved, sleep timer kept, with no timer firing', async () => {
    await playing('film next');
    w.c.setSleep(15);
    const tv = w.tv;
    for (let s = 1; s <= 14 * 60; s++) {
      w.clock.freeze(1000);
      tv.emit({ player: 'playing', positionMs: s * 1000 });
    }
    expect(w.s.phase).toBe('connected');
    expect(getResume(w.db, 'library:film')!.positionMs).toBeGreaterThan(13.7 * MIN);
    w.clock.freeze(MIN);
    tv.emit({ player: 'playing', positionMs: 15 * MIN });
    expect([w.s.phase, tv.ended]).toEqual(['disconnected', true]);
  });

  it('E-09 the silence of a stopped app is not a TV that stands still', async () => {
    await playing('film');
    await w.wait(5000);
    w.clock.freeze(10 * MIN);
    await w.wait(3000);
    expect(w.s).toMatchObject({ status: 'playing', problem: null });
    w.cast.behaviours.set('film', 'black'); // a real one is still found afterwards
    await w.wait(12_000);
    expect(w.s.problem!.code).toBe('E-09');
  });
});

it('a load given up after its time limit, that resolves quietly later, does not count for the new item', async () => {
  await playing('a b c');
  w.cast.loadMs = 25_000;
  w.c.next();
  await w.wait(20_500);
  expect(w.s.problem).toMatchObject({ code: 'E-06', reason: 'timeout', item: { name: 'b' } });
  w.cast.loadMs = 1e9; // c never answers by itself
  w.c.next();
  await w.wait(6000); // b answers now
  expect([w.now, w.s.status]).toEqual(['c', 'loading']);
  for (const s of w.cast.sessions) s.overlapped = false; // the one overlap allowed: after the limit
});

describe('reading from React', () => {
  it('the snapshot stays the same object while only the position moves', async () => {
    await playing();
    await w.wait(6000);
    const before = w.s;
    let changes = 0;
    let moves = 0;
    w.c.subscribe(() => changes++);
    const off = w.c.subscribeProgress(() => moves++);
    await w.wait(3000);
    expect([changes, moves, w.s === before]).toEqual([0, 3, true]);
    expect(w.c.getProgress()).toBe(w.c.getProgress());
    off();
    await w.wait(1000);
    expect(moves).toBe(3);
  });

  it('a database that fails does not stop the film', async () => {
    await playing();
    (w.db as unknown as { $client: { close(): void } }).$client.close();
    await w.wait(70_000);
    expect(w.s.status).toBe('playing');
    expect(w.errors.length).toBeGreaterThan(0);
  });
});

describe('what S-12 and S-16 read', () => {
  it('profile: what the file holds, while it is on the TV; gone with it', async () => {
    const profile = { audio: [{ index: 0 }, { index: 1 }], subtitles: [] } as unknown as NonNullable<FormatCheck['profile']>;
    w.media.checks.set('a', { verdict: 'good', reasons: [], formatKey: 'mp4/h264/aac', profile });
    await playing('a b');
    expect(w.s.profile).toBe(profile);
    w.c.next();
    await w.wait(500);
    expect(w.s.profile).toBeNull();
    await w.c.stopCasting();
    expect(w.s.profile).toBeNull();
  });

  it('photo time: grows, stands still while paused, restarts on the next photo', async () => {
    await w.connect();
    w.c.startSlideshow(list('p1 p2 p3', 'photo'), { seconds: 10, shuffle: false, repeat: true, startIndex: 0 });
    await w.wait(1500);
    expect(w.c.photoNow()).toEqual({ part: expect.any(Number), running: true });
    await w.wait(4000);
    const part = w.c.photoNow()!.part;
    expect(part).toBeGreaterThan(0.4);
    expect(part).toBeLessThan(0.6);
    w.c.pause();
    await w.wait(3000);
    const held = w.c.photoNow()!;
    await w.wait(3000);
    expect([held.running, w.c.photoNow()!.part]).toEqual([false, held.part]);
    w.c.play();
    await w.wait(6000);
    expect(w.c.photoNow()!.part).toBeLessThan(held.part);
  });

  it('"Play again" after Stop on the TV, with the session gone: the same TV, the same place', async () => {
    await playing('a b');
    await w.wait(5000);
    w.tv.emit({ connection: 'ended', endReason: 'takenOver' });
    expect(w.s.phase).toBe('disconnected');
    const again = w.c.playAgain();
    await w.wait(1000);
    expect(await again).toBe('connected');
    await w.wait(500);
    expect([w.s.phase, w.s.status, w.now]).toEqual(['connected', 'playing', 'a']);
    expect(await w.c.playAgain()).toBe('started');
  });
});

describe('S-16 music, and the mark of a cast that was cut', () => {
  const slides = async () => {
    await w.connect();
    w.c.startSlideshow(list('p1 p2 p3 p4 p5', 'photo'), { seconds: 5, shuffle: false, repeat: true, startIndex: 0 });
    await w.wait(1500);
  };

  it('music chosen while the photos run: begins at once; changed; none', async () => {
    await slides();
    expect([w.music.log, w.s.hasMusic]).toEqual([[], false]);
    w.c.setMusic(list('m1 m2', 'audio'));
    expect([w.music.log, w.s.hasMusic]).toEqual([['start:2'], true]);
    w.c.setMusic(list('m3', 'audio'));
    expect(w.music.log).toEqual(['start:2', 'stop', 'start:1']);
    w.c.setMusic([]);
    expect([w.music.log.at(-1), w.s.hasMusic]).toEqual(['stop', false]);
    await w.wait(11_000);
    expect(w.music.log).toHaveLength(4);
  });

  it('its own Pause: the photos go on and the next ones leave it paused; Play goes on with it', async () => {
    await slides();
    w.c.setMusic(list('m1', 'audio'));
    w.c.pauseMusic();
    const first = w.now;
    await w.wait(11_000);
    expect(w.now).not.toBe(first);
    w.c.pause();
    w.c.play();
    expect(w.music.log).toEqual(['start:1', 'pause']);
    w.c.resumeMusic();
    expect(w.music.log).toEqual(['start:1', 'pause', 'resume']);
  });

  it('paused slideshow: music chosen then waits for the photos', async () => {
    await slides();
    w.c.pause();
    w.c.setMusic(list('m1', 'audio'));
    w.c.resumeMusic();
    expect(w.music.log).toEqual([]);
    w.c.play();
    expect(w.music.log).toEqual(['start:1']);
  });

  it('marked while something is on the TV, not after Stop, a lost TV or the end of the queue', async () => {
    const mark = () => getSetting(w.db, 'castWasOn');
    expect(mark()).toBe(false);
    await playing();
    expect(mark()).toBe(true);
    w.c.pause();
    expect(mark()).toBe(true);
    await w.c.stopCasting();
    expect(mark()).toBe(false);
    await playing();
    w.tv.emit({ connection: 'ended', endReason: 'lost' });
    expect(mark()).toBe(false);
  });

  it('found at the next start: said once, until it was answered', () => {
    setSettings(w.db, { castWasOn: true });
    w.c.restore();
    expect([w.s.batteryHint, getSetting(w.db, 'castWasOn')]).toEqual([true, false]);
    w.c.batteryHintDone();
    expect([w.s.batteryHint, getSetting(w.db, 'batteryHintShown')]).toEqual([false, true]);
  });

  it('a cast before the restore does not hide the mark', async () => {
    setSettings(w.db, { castWasOn: true });
    await playing();
    expect([w.s.batteryHint, getSetting(w.db, 'castWasOn')]).toEqual([true, true]);
  });
  it('U-01: said only when the phone ended the app, not the person, an update or a crash', () => {
    const after = (reason: number, description?: string) => {
      const next = new World();
      setSettings(next.db, { castWasOn: true });
      next.host.exit = { reason, description };
      next.c.restore();
      return next.s.batteryHint;
    };
    // Low memory, signalled, too much use, frozen, unknown, other: the phone. Swiped from Recents ("remove task"), force
    // stop, user stopped, update, crash, ANR: not the phone.
    expect([3, 2, 9, 14, 0, 13].map((r) => after(r))).toEqual([true, true, true, true, true, true]);
    expect([after(13, 'remove task'), after(10), after(11), after(16), after(4), after(6)]).toEqual([false, false, false, false, false, false]);
  });
  it('answered before: nothing is said', () => {
    setSettings(w.db, { castWasOn: true, batteryHintShown: true });
    w.c.restore();
    expect(w.s.batteryHint).toBe(false);
  });
});

it('S-17 subtitles: another choice or timing sends the same film again from the same place; the style is applied live', async () => {
  await playing('a b');
  await w.wait(20_000);
  w.c.setCaption({ source: 'file', uri: 'content://s.srt', name: 's.srt' });
  await w.wait(500);
  expect(w.media.requests.at(-1)).toMatchObject({ caption: { name: 's.srt' }, captionOffsetMs: 0, subtitleStyle: { size: 'medium', background: 'dim' } });
  expect(w.tv.loads.at(-1)!.startMs).toBeGreaterThan(18_000);
  for (let i = 1; i <= 3; i++) w.c.setCaptionOffset(i * 500);
  w.c.setCaptionOffset(99_000);
  await w.wait(1000);
  expect([w.s.captionOffsetMs, w.media.requests.at(-1)!.captionOffsetMs]).toEqual([60_000, 60_000]);
  w.c.next();
  await w.wait(500);
  expect(w.s).toMatchObject({ caption: 'auto', captionOffsetMs: 0 });
});

it('S-17 subtitles chosen at "Queue finished" go with the film when it is played again (Q3a-02)', async () => {
  await playing('a', 'video', 20 * SEC);
  await w.wait(21_000);
  expect(w.s.status).toBe('finished');
  w.c.setCaption({ source: 'file', uri: 'content://s.srt', name: 's.srt' });
  w.c.setCaptionOffset(1000);
  expect(await w.c.playAgain()).toBe('started');
  await w.wait(500);
  expect(w.s).toMatchObject({ status: 'playing', caption: { name: 's.srt' }, captionOffsetMs: 1000 });
  expect(w.media.requests.at(-1)).toMatchObject({ caption: { name: 's.srt' }, captionOffsetMs: 1000 });
});
