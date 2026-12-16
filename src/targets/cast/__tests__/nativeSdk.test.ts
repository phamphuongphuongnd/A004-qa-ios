import { NativeModules } from 'react-native';

import { request } from '../../dlna/testing';
import { isReplaced, isSilence, mediaErrorCode, sdkErrorCode } from '../errors';
import { toLoad } from '../media';
import { createNativeSdk, toDevice, toStatus } from '../nativeSdk';

const mockState = { playServices: 'success' as string | null, castState: 'notConnected' as string | null };
const mockLoad = jest.fn(async (_r: object) => {});
jest.mock('react-native-google-cast', () => ({
  __esModule: true,
  default: {
    discoveryManager: {},
    sessionManager: {},
    getPlayServicesState: async () => mockState.playServices,
    getCastState: async () => mockState.castState,
  },
  CastSession: class {},
  RemoteMediaClient: class {
    loadMedia = (r: object) => mockLoad(r);
  },
  CastState: { CONNECTED: 'connected', CONNECTING: 'connecting' },
  PlayServicesState: { SUCCESS: 'success' },
}));
jest.mock('react-native', () => ({ Platform: { OS: 'android' }, NativeModules: {} }));
jest.mock('expo', () => ({ NativeModule: class {}, requireOptionalNativeModule: () => null }));

type Device = Parameters<typeof toDevice>[0];
type Status = NonNullable<Parameters<typeof toStatus>[0]>;

describe('what the library gives', () => {
  it('is usable only with Play services AND a Cast state', async () => {
    const sdk = createNativeSdk();
    expect(await sdk.usable()).toBe(false); // the library is not in this build
    NativeModules.RNGCCastContext = {};
    expect(await sdk.usable()).toBe(true);
    for (const s of ['missing', 'updateRequired', 'disabled', null]) {
      mockState.playServices = s;
      expect(await sdk.usable()).toBe(false);
    }
    mockState.playServices = 'success';
    mockState.castState = null; // Cast itself did not start
    expect(await sdk.usable()).toBe(false);
    mockState.castState = 'notConnected';
  });

  it('devices: Android writes the address as InetAddress.toString()', () => {
    const d = { deviceId: 'x', friendlyName: 'TV', modelName: 'Chromecast', ipAddress: '/192.168.1.50', capabilities: ['AudioOut', 'VideoOut'], isOnLocalNetwork: true };
    expect(toDevice(d as Device)).toEqual({ id: 'x', name: 'TV', model: 'Chromecast', ip: '192.168.1.50', screen: true, local: true });
    expect(toDevice({ ...d, ipAddress: '/fe80::1%wlan0', capabilities: ['AudioOut'] } as Device)).toMatchObject({ ip: 'fe80::1', screen: false });
    expect(toDevice({ ...d, ipAddress: null, capabilities: [] } as unknown as Device)).toMatchObject({ ip: undefined, screen: undefined });
  });

  it('status: whose media it is, seconds to ms, no length = unknown', () => {
    const base = { playerState: 'playing', idleReason: null, streamPosition: 12.3456, isMuted: false, playbackRate: 1, queueItems: [], volume: 1 };
    const of = (mediaInfo: object | null) => toStatus({ ...base, mediaInfo } as unknown as Status);
    expect(of({ contentUrl: 'u', streamDuration: 60.5, customData: { tvbeam: 'a-1' } })).toEqual({
      player: 'playing', idleReason: undefined, positionMs: 12_346, durationMs: 60_500, loadId: 'a-1', hasMedia: true,
    });
    expect(of({ contentUrl: 'u', streamDuration: 0, customData: null })).toMatchObject({ durationMs: undefined, loadId: undefined, hasMedia: true });
    expect(of(null)).toMatchObject({ hasMedia: false });
    expect(toStatus(null)).toBeNull();
  });
});

describe('what is sent', () => {
  it('a film with subtitles and a poster', async () => {
    const caption = { url: 'http://p/s.vtt', mime: 'text/vtt', style: { size: 'medium', background: 'dim' } } as const;
    await createNativeSdk().load(toLoad(request('video', { startMs: 1_500, durationMs: 60_000, posterUrl: 'http://p/i.jpg', caption }), 'a-1'));
    expect(mockLoad).toHaveBeenCalledWith({
      autoplay: true,
      startTime: 1.5,
      mediaInfo: {
        contentId: 'http://192.168.1.20:8735/token/v.mp4',
        contentUrl: 'http://192.168.1.20:8735/token/v.mp4',
        contentType: 'video/mp4',
        streamType: 'buffered',
        streamDuration: 60,
        customData: { tvbeam: 'a-1' },
        metadata: { type: 'movie', title: 'v.mp4', images: [{ url: 'http://p/i.jpg' }] },
        mediaTracks: [{ id: 1, type: 'text', subtype: 'subtitles', contentId: 'http://p/s.vtt', contentType: 'text/vtt', language: 'und', name: 'Subtitles' }],
        textTrackStyle: expect.objectContaining({ backgroundColor: '#00000099', fontScale: 1 }),
      },
    });
  });

  it('music: artist and album; photo: no position, no length; no key without a value', () => {
    const song = toLoad(request('audio', { subtitle: 'Folder' }, { artist: 'Kado', album: 'Night' }), 'i');
    expect(song.metadata).toEqual({ type: 'musicTrack', title: 'a.mp3', artist: 'Kado', albumTitle: 'Night' });
    const photo = toLoad(request('photo', { startMs: 900, durationMs: 5 }), 'i');
    expect(photo).toMatchObject({ startMs: 0, durationMs: undefined });
    expect(Object.keys(photo.metadata)).toEqual(['type', 'title']);
  });
});

describe('errors', () => {
  it.each([
    ['TIMEOUT', 'timeout'],
    ['The request timed out.', 'timeout'],
    ['NETWORK_ERROR', 'unreachable'],
    ['No session', 'unreachable'],
    ['Cast socket status code 2250', 'unreachable'],
    ['Cast socket status code 2278', 'refused'],
    ['Cast session status code 2155', 'unreachable'],
    ['APPLICATION_NOT_FOUND', 'refused'],
    ['INVALID_REQUEST', 'refused'],
    ['Cast media loading status code 2100', 'unknown'],
    ['', 'unknown'],
  ])('%s is %s', (text, code) => {
    expect(sdkErrorCode(new Error(text))).toBe(code);
    expect(isSilence(text)).toBe(code === 'timeout' || code === 'unreachable');
  });

  it('a command overtaken by a newer one', () => {
    expect(isReplaced(new Error('Cast media loading status code 2103'))).toBe(true);
    expect(isReplaced(new Error('The request was aborted because a similar and overridding request was initiated.'))).toBe(true);
    expect(isReplaced(new Error('Cast media loading status code 2100'))).toBe(false);
  });

  it('the same code means two things: did the TV read the file?', () => {
    expect(mediaErrorCode({ code: 104 }, true)).toBe('unsupported');
    expect(mediaErrorCode({ code: 104 }, false)).toBe('fetchFailed');
    expect(mediaErrorCode({ code: 104 }, undefined)).toBe('unsupported');
    expect(mediaErrorCode({ code: 301 }, true)).toBe('fetchFailed');
    expect(mediaErrorCode({ code: 411 }, true)).toBe('unsupported');
    expect(mediaErrorCode(null, true)).toBe('unknown');
    expect(mediaErrorCode(null, false)).toBe('fetchFailed');
  });
});
