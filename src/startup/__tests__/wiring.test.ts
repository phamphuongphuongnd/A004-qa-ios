/** Start-up on a phone where every native part is missing: the app still starts, and says which parts are broken. */
import { cast, type CastSnapshot } from '@/state';

import { brokenParts } from '../lazy';
import { afterFirstFrame, remotesReady, startApp } from '../wiring';

const mockBoom = (what: string) => {
  throw new Error(`${what} is not in this build`);
};
const mockSpy = { trim: jest.fn(), castStart: jest.fn(() => Promise.resolve()) };
/** Parts asked for, in order. */
const mockLoaded: string[] = [];

jest.mock('@/db', () => {
  const { makeTestDb } = jest.requireActual('@/db/testing/testDb') as typeof import('@/db/testing/testDb');
  return { db: makeTestDb(), getNetworkFolder: () => undefined, trimResume: () => void mockSpy.trim() };
});
jest.mock('@/server', () => ({ fileServer: () => mockBoom('server') }));
jest.mock('@/playback', () => ({ playbackHost: () => mockBoom('playback') }));
jest.mock('@/net', () => ({ lanNetwork: () => mockBoom('net'), lanHttp: () => mockBoom('net') }));
jest.mock('@/remotes', () => ({ initRemotes: () => mockBoom('tls') }));
jest.mock('@/state/audioEngine', () => ({ phoneAudio: {} }));
jest.mock('@/media/preparer', () => ({ createMediaPreparer: () => mockBoom('media') }));
jest.mock('@/sources/mediaServer', () => ({ mediaServers: {} }));
jest.mock('@/sources/smb', () => ({ smb: {} }));
jest.mock('@/targets/cast', () => ({
  get castProvider() {
    mockLoaded.push('cast');
    return { start: () => mockSpy.castStart() };
  },
}));
jest.mock('@/targets/dlna', () => ({
  get dlnaProvider() {
    mockLoaded.push('dlna');
    throw new Error('dlna is not in this build');
  },
}));
jest.mock('@/targets/airplay', () => ({ airPlayProvider: {} }));
jest.mock('@/targets/browser', () => ({ browserProvider: {} }));

it('starts without its native parts, loads no TV kind before it is needed, and casting fails with a message', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  expect(startApp).not.toThrow();
  startApp(); // a second call does nothing
  expect(cast().getSnapshot().phase).toBe('disconnected');
  expect(remotesReady()).toBe(false);
  expect(brokenParts().sort()).toEqual(['notification', 'remotes']);
  expect(mockLoaded).toEqual([]);

  const target = { id: 'x', kind: 'dlna', name: 'TV' } as never;
  await expect(cast().connect([target])).resolves.toBe('failed');
  expect((cast().getSnapshot() as CastSnapshot).problem).not.toBeNull();
  expect(brokenParts()).toContain('dlna');
});

it('after the first frame: the last queue, the Cast SDK; tidying comes later; all of it once', () => {
  jest.useFakeTimers();
  const restore = jest.spyOn(cast(), 'restore');
  afterFirstFrame();
  afterFirstFrame();
  expect(restore).not.toHaveBeenCalled();
  jest.advanceTimersByTime(100);
  expect(restore).toHaveBeenCalledTimes(1);
  expect(mockSpy.castStart).toHaveBeenCalledTimes(1);
  expect(mockSpy.trim).not.toHaveBeenCalled();
  jest.advanceTimersByTime(6000);
  expect(mockSpy.trim).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
});
