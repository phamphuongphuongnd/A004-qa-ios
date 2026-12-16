import { NativeModule, requireOptionalNativeModule } from 'expo';
import { NativeModules, Platform } from 'react-native';
import CastContext, {
  CastSession,
  CastState,
  PlayServicesState,
  RemoteMediaClient,
  type Device,
  type MediaInfo,
  type MediaStatus,
} from 'react-native-google-cast';

import type { CastSdk, SdkDevice, SdkMediaError, SdkMediaStatus, SdkSessionEvent } from './sdk';

/** modules/tvbeam-cast, Android only. */
declare class Extra extends NativeModule<{ onMediaError(error: SdkMediaError): void }> {}

/** iPhone answers NSNull for what it does not know; Android leaves it out. */
const known = <T>(v: T | null | undefined): T | undefined => v ?? undefined;

export function toDevice(d: Device): SdkDevice {
  return {
    id: d.deviceId,
    name: d.friendlyName,
    model: known(d.modelName),
    // Android: InetAddress.toString() = "/192.168.1.50", "host/192.168.1.50" or "/fe80::1%wlan0".
    ip: known(d.ipAddress)?.replace(/^.*\//, '').replace(/%.*$/, '') || undefined,
    screen: d.capabilities?.length ? d.capabilities.includes('VideoOut') : undefined,
    local: d.isOnLocalNetwork,
  };
}

const ms = (seconds: number | null | undefined): number | undefined =>
  typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : undefined;

export function toStatus(s: MediaStatus | null | undefined): SdkMediaStatus | null {
  if (!s) return null;
  const custom = s.mediaInfo?.customData as { tvbeam?: unknown } | null | undefined;
  return {
    player: s.playerState ?? null,
    idleReason: known(s.idleReason),
    positionMs: ms(s.streamPosition) ?? 0,
    durationMs: ms(s.mediaInfo?.streamDuration) || undefined,
    loadId: typeof custom?.tvbeam === 'string' ? custom.tvbeam : undefined,
    hasMedia: !!s.mediaInfo,
  };
}

/** Lazy parts: importing this file must not need the native modules (Jest). */
export function createNativeSdk(): CastSdk {
  const { sessionManager, discoveryManager } = CastContext;
  const session = new CastSession({});
  const client = new RemoteMediaClient();
  const extra = requireOptionalNativeModule<Extra>('TVBeamCast');

  return {
    async usable() {
      if (!NativeModules.RNGCCastContext) return false;
      if (Platform.OS === 'ios') return true;
      if ((await CastContext.getPlayServicesState()) !== PlayServicesState.SUCCESS) return false;
      // Play services are there but Cast itself did not start (its part is missing or blocked): no state either.
      return (await CastContext.getCastState()) !== null;
    },
    startDiscovery: () => discoveryManager.startDiscovery(),
    stopDiscovery: () => discoveryManager.stopDiscovery(),
    devices: async () => (await discoveryManager.getDevices()).map(toDevice),
    onDevices(listener) {
      const sub = discoveryManager.onDevicesUpdated((list) => listener(list.map(toDevice)));
      return () => sub.remove();
    },

    async busy() {
      // Not getCurrentCastSession(): on iPhone it reads the SDK outside the main thread.
      const state = await CastContext.getCastState();
      return state === CastState.CONNECTED || state === CastState.CONNECTING;
    },
    startSession: async (id) => !!(await sessionManager.startSession(id)),
    endSession: (stopReceiver) => sessionManager.endCurrentSession(stopReceiver),
    onSession(listener) {
      const tell = (event: SdkSessionEvent) => () => listener(event);
      const subs = [
        sessionManager.onSessionStarting(tell({ type: 'starting' })),
        sessionManager.onSessionStarted(tell({ type: 'started' })),
        sessionManager.onSessionStartFailed((_, error) => listener({ type: 'startFailed', error: known(error) })),
        sessionManager.onSessionSuspended(tell({ type: 'suspended' })),
        sessionManager.onSessionResuming(tell({ type: 'resuming' })),
        sessionManager.onSessionResumed(tell({ type: 'resumed' })),
        sessionManager.onSessionEnding(tell({ type: 'ending' })),
        sessionManager.onSessionEnded((_, error) => listener({ type: 'ended', error: known(error) })),
      ];
      return () => subs.forEach((s) => s.remove());
    },
    async connectedDevice() {
      const device = await session.getCastDevice();
      return device ? toDevice(device) : null;
    },

    async volume() {
      const [level, muted] = await Promise.all([session.getVolume(), session.isMute()]);
      return { level, muted: !!muted };
    },
    // Typed as void in the library, but both are promises.
    setVolume: async (level) => await (session.setVolume(level) as unknown as Promise<void>),
    setMuted: async (muted) => await (session.setMute(muted) as unknown as Promise<void>),

    load(r) {
      const mediaInfo: MediaInfo = {
        contentId: r.url,
        contentUrl: r.url,
        contentType: r.mime,
        streamType: 'buffered' as MediaInfo['streamType'],
        customData: { tvbeam: r.loadId },
        metadata: r.metadata,
      };
      if (r.durationMs) mediaInfo.streamDuration = r.durationMs / 1000;
      if (r.caption) {
        const { trackId, url, mime, language, name, style } = r.caption;
        mediaInfo.mediaTracks = [{ id: trackId, type: 'text', subtype: 'subtitles', contentId: url, contentType: mime, language, name }];
        mediaInfo.textTrackStyle = style;
      }
      return client.loadMedia({ autoplay: true, mediaInfo, startTime: r.startMs / 1000 });
    },
    async refresh() {
      await client.requestStatus();
      return toStatus(await client.getMediaStatus());
    },
    onStatus(listener) {
      const sub = client.onMediaStatusUpdated((s) => listener(toStatus(s)));
      return () => sub.remove();
    },
    onMediaError(listener) {
      const sub = extra?.addListener('onMediaError', listener);
      return () => sub?.remove();
    },
    play: () => client.play(),
    pause: () => client.pause(),
    seek: (positionMs) => client.seek({ position: positionMs / 1000 }),
    stop: () => client.stop(),
    setTracks: (ids) => client.setActiveTrackIds(ids),
    setTextStyle: (style) => client.setTextTrackStyle(style),
  };
}
