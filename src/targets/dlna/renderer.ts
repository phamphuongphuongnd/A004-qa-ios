import type { LanHttp } from '@/net/http';
import { serviceOf, type UpnpDevice, type UpnpService } from '@/net/upnp/device';
import { isHttpGet, parseProtocolList, type ProtocolInfo } from '@/net/upnp/protocolInfo';
import { parseScpd, type Scpd } from '@/net/upnp/scpd';
import { soapCall, type SoapArgs } from '@/net/upnp/soap';
import { formatUpnpTime, parseUpnpTime } from '@/net/upnp/time';
import { decodeXmlBytes } from '@/net/upnp/xml';

export type TransportState = 'PLAYING' | 'PAUSED_PLAYBACK' | 'STOPPED' | 'TRANSITIONING' | 'NO_MEDIA_PRESENT';
export type SeekUnit = 'REL_TIME' | 'ABS_TIME';

/** What the TV says about itself when connecting. Anything it does not say counts as possible. */
export interface RendererInfo {
  sink: ProtocolInfo[];
  seekUnits: SeekUnit[];
  volume: { min: number; max: number } | null;
  canMute: boolean;
}

const I = ['InstanceID', 0] as const;
const MASTER = ['Channel', 'Master'] as const;
/** Loading can wake up a disk or ask the user on the TV; the rest answers in milliseconds or not at all. */
const SLOW_MS = 15_000;
const QUICK_MS = 5_000;
const POLL_MS = 3_000;

/** The three services of a MediaRenderer as typed calls. No state, no retries: those are the session's business. */
export class Renderer {
  private readonly av: UpnpService;
  private readonly rc: UpnpService | undefined;
  private readonly cm: UpnpService | undefined;

  constructor(
    private readonly http: LanHttp,
    device: UpnpDevice,
  ) {
    const av = serviceOf(device, 'AVTransport');
    if (!av) throw new Error('not a renderer');
    this.av = av;
    this.rc = serviceOf(device, 'RenderingControl');
    this.cm = serviceOf(device, 'ConnectionManager');
  }

  private call(service: UpnpService, action: string, args: SoapArgs, timeoutMs: number, signal?: AbortSignal) {
    return soapCall(this.http, service, action, args, { timeoutMs, signal });
  }

  async readInfo(signal?: AbortSignal): Promise<RendererInfo> {
    const scpd = async (s: UpnpService | undefined): Promise<Scpd> => {
      if (!s?.scpdUrl) return parseScpd('');
      const r = await this.http({ method: 'GET', url: s.scpdUrl, timeoutMs: QUICK_MS, signal });
      return parseScpd(r.status === 200 ? decodeXmlBytes(r.body) : '');
    };
    const or = <T>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
    const none = parseScpd('');
    const [sink, av, rc] = await Promise.all([
      or(
        this.cm
          ? this.call(this.cm, 'GetProtocolInfo', [], QUICK_MS, signal).then((r) => parseProtocolList(r.Sink).filter(isHttpGet))
          : Promise.resolve([]),
        [],
      ),
      or(scpd(this.av), none),
      or(scpd(this.rc), none),
    ]);
    const has = (s: Scpd, action: string) => s.actions.size === 0 || s.actions.has(action);
    const modes = av.allowed('A_ARG_TYPE_SeekMode');
    const units: SeekUnit[] = ['REL_TIME', 'ABS_TIME'];
    const named = units.filter((u) => modes.includes(u));
    return {
      sink,
      seekUnits: !has(av, 'Seek') ? [] : named.length || modes.length ? named : units,
      volume: this.rc && has(rc, 'SetVolume') ? (rc.range('Volume') ?? { min: 0, max: 100 }) : null,
      canMute: !!this.rc && has(rc, 'SetMute'),
    };
  }

  setUri(url: string, didl: string, signal?: AbortSignal) {
    return this.call(this.av, 'SetAVTransportURI', [I, ['CurrentURI', url], ['CurrentURIMetaData', didl]], SLOW_MS, signal);
  }
  play(signal?: AbortSignal) {
    return this.call(this.av, 'Play', [I, ['Speed', 1]], SLOW_MS, signal);
  }
  pause() {
    return this.call(this.av, 'Pause', [I], QUICK_MS);
  }
  stop(timeoutMs = QUICK_MS) {
    return this.call(this.av, 'Stop', [I], timeoutMs);
  }
  seek(unit: SeekUnit, ms: number, signal?: AbortSignal) {
    return this.call(this.av, 'Seek', [I, ['Unit', unit], ['Target', formatUpnpTime(ms)]], QUICK_MS, signal);
  }
  async transport(): Promise<{ state: TransportState | null; error: boolean }> {
    const r = await this.call(this.av, 'GetTransportInfo', [I], POLL_MS);
    const s = (r.CurrentTransportState ?? '').toUpperCase();
    const known: TransportState[] = ['PLAYING', 'PAUSED_PLAYBACK', 'STOPPED', 'TRANSITIONING', 'NO_MEDIA_PRESENT'];
    return { state: known.find((k) => k === s) ?? null, error: /ERROR/i.test(r.CurrentTransportStatus ?? '') };
  }
  async position(): Promise<{ positionMs?: number; durationMs?: number; uri: string }> {
    const r = await this.call(this.av, 'GetPositionInfo', [I], POLL_MS);
    const rel = parseUpnpTime(r.RelTime);
    return {
      // Some TVs leave one of the two at zero.
      positionMs: rel || parseUpnpTime(r.AbsTime) || rel,
      durationMs: parseUpnpTime(r.TrackDuration) || undefined,
      uri: r.TrackURI ?? '',
    };
  }
  async volume(): Promise<number | undefined> {
    if (!this.rc) return undefined;
    const r = await this.call(this.rc, 'GetVolume', [I, MASTER], POLL_MS);
    const n = Number(r.CurrentVolume);
    return r.CurrentVolume && Number.isFinite(n) ? n : undefined;
  }
  async muted(): Promise<boolean | undefined> {
    if (!this.rc) return undefined;
    const r = await this.call(this.rc, 'GetMute', [I, MASTER], POLL_MS);
    return r.CurrentMute ? /^(1|true|yes)$/i.test(r.CurrentMute) : undefined;
  }
  async setVolume(value: number): Promise<void> {
    if (this.rc) await this.call(this.rc, 'SetVolume', [I, MASTER, ['DesiredVolume', value]], QUICK_MS);
  }
  async setMuted(muted: boolean): Promise<void> {
    if (this.rc) await this.call(this.rc, 'SetMute', [I, MASTER, ['DesiredMute', muted ? 1 : 0]], QUICK_MS);
  }
}
