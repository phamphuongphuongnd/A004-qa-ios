import type { MediaItem, MediaKind } from '@/media/types';
import { LanHttpError, type LanHttp } from '@/net/http';
import { lanHttp, lanNetwork, type LanNetworkPlus } from '@/net/lan';
import { SourceError, type SidecarSubtitle } from '@/net/sourceError';
import { isKind, parseDeviceDescription, serviceOf, type UpnpDevice, type UpnpService } from '@/net/upnp/device';
import { parseDidl, type DidlObject } from '@/net/upnp/didlParse';
import { soapCall, UpnpError, type SoapArgs } from '@/net/upnp/soap';
import { ST_MEDIA_SERVER, usnToUdn } from '@/net/upnp/ssdp';
import { urlParts } from '@/net/upnp/url';
import { decodeXmlBytes } from '@/net/upnp/xml';
import type { Availability } from '@/targets/types';

import { lastSegment, objectIdOf, toMediaItem, type Place } from './items';

/** A DLNA server in the home (CONTEXT.md "Media server"). Can be stored and opened again later. */
export interface MediaServer {
  /** UDN: the same box after a restart or a new address. */
  id: string;
  name: string;
  brand?: string;
  model?: string;
  ip?: string;
  descriptionUrl: string;
}
export interface ServerFolder {
  id: string;
  name: string;
  count?: number;
}
export interface FolderPage {
  folders: ServerFolder[];
  items: MediaItem[];
  /** Pass as `start` for the rest; null = that was all. */
  next: number | null;
}

export const ROOT_FOLDER = '0';
const PAGE = 100;
const DESCRIBE_MS = 5_000;
/** A NAS may have to wake its disks first. */
const BROWSE_MS = 20_000;
const FIND_AGAIN_MS = 4_000;

function toSourceError(e: unknown): SourceError {
  if (e instanceof SourceError) return e;
  if (e instanceof LanHttpError) return new SourceError(e.kind === 'aborted' ? 'cancelled' : 'unreachable', e.message);
  if (e instanceof UpnpError) {
    if (e.code === 701 || e.code === 710) return new SourceError('notFound', e.message); // no such object / container
    if (e.code === 801 || e.httpStatus === 401 || e.httpStatus === 403) return new SourceError('noAccess', e.message);
  }
  return new SourceError('unknown', e instanceof Error ? e.message : String(e));
}

const isServer = (d: UpnpDevice) => isKind(d.type, 'MediaServer') && serviceOf(d, 'ContentDirectory') !== undefined;

export class MediaServers {
  constructor(
    private readonly net: () => LanNetworkPlus,
    private readonly http: () => LanHttp,
  ) {}

  async availability(): Promise<Availability> {
    const net = this.net();
    if (!net.ssdpAvailable) return 'notOnThisPhone';
    if (!(await net.wifi()).connected) return 'noWifi';
    return (await net.localNetworkAllowed()) ? 'ready' : 'needsPermission';
  }

  /** Reports every server once per address until `signal` aborts. */
  async discover(onFound: (server: MediaServer) => void, signal: AbortSignal): Promise<void> {
    const asked = new Set<string>();
    await this.net().ssdpSearch(
      [ST_MEDIA_SERVER],
      (a) => {
        const url = a.headers.location;
        if (!url || asked.has(url) || (a.headers.st && !isKind(a.headers.st, 'MediaServer'))) return;
        asked.add(url);
        void this.serversAt(url, signal).then(
          (list) => {
            if (!signal.aborted) list.forEach((d) => onFound(toServer(d, url, a.ip)));
          },
          () => void asked.delete(url),
        );
      },
      signal,
    );
  }

  /** Rejects with SourceError `unreachable` (E-07) when the server is off. */
  async open(server: MediaServer, signal: AbortSignal): Promise<MediaServerBrowser> {
    let url = server.descriptionUrl;
    let device = (await this.serversAt(url, signal).catch(() => [])).find((d) => d.udn === server.id);
    if (!device && !signal.aborted) {
      const again = await this.locate(server.id, signal);
      if (again) [device, url] = [again.device, again.url];
    }
    if (signal.aborted) throw new SourceError('cancelled');
    const directory = device && serviceOf(device, 'ContentDirectory');
    if (!device || !directory) throw new SourceError('unreachable', 'the server does not answer');
    const wifi = await this.net().wifi();
    const place: Place = { serverId: device.udn, serverHost: urlParts(url)?.host ?? '', phoneIp: wifi.ip, prefix: wifi.prefix };
    const browser = new MediaServerBrowser(toServer(device, url, undefined), this.http(), directory, place);
    await browser.readSearch(signal);
    return browser;
  }

  private async serversAt(url: string, signal: AbortSignal): Promise<UpnpDevice[]> {
    const r = await this.http()({ method: 'GET', url, timeoutMs: DESCRIBE_MS, signal });
    return r.status === 200 ? parseDeviceDescription(decodeXmlBytes(r.body), url).filter(isServer) : [];
  }

  /** Kodi and others take a new port at every start. Opens only the description of the server asked for. */
  private async locate(udn: string, outer: AbortSignal): Promise<{ device: UpnpDevice; url: string } | null> {
    const stop = new AbortController();
    const end = () => stop.abort();
    outer.addEventListener('abort', end);
    const timer = setTimeout(end, FIND_AGAIN_MS);
    let found: { device: UpnpDevice; url: string } | null = null;
    const opened = new Set<string>();
    const pending: Promise<void>[] = [];
    try {
      await this.net().ssdpSearch(
        [ST_MEDIA_SERVER],
        (a) => {
          const url = a.headers.location;
          if (!url || opened.has(url) || usnToUdn(a.headers.usn) !== udn) return;
          opened.add(url);
          const look = async () => {
            const device = (await this.serversAt(url, outer)).find((d) => d.udn === udn);
            if (!device) return;
            found ??= { device, url };
            end();
          };
          pending.push(look().catch(() => void opened.delete(url)));
        },
        stop.signal,
      );
      await Promise.all(pending);
    } catch {
      // searching is not possible right now: same as not found
    } finally {
      clearTimeout(timer);
      outer.removeEventListener('abort', end);
    }
    return found;
  }
}

function toServer(d: UpnpDevice, url: string, ip: string | undefined): MediaServer {
  return { id: d.udn, name: d.name, brand: d.brand, model: d.model, ip: ip ?? urlParts(url)?.host, descriptionUrl: url };
}

/** One server's ContentDirectory. Every method rejects with SourceError. */
export class MediaServerBrowser {
  private searchBy: { title: boolean; kind: boolean } = { title: false, kind: false };

  constructor(
    readonly server: MediaServer,
    private readonly http: LanHttp,
    private readonly directory: UpnpService,
    private readonly place: Place,
  ) {}

  /** false = this server cannot search by name (Kodi): filter the open folder instead. */
  get canSearch(): boolean {
    return this.searchBy.title;
  }

  async readSearch(signal?: AbortSignal): Promise<void> {
    const caps = await this.call('GetSearchCapabilities', [], signal).then(
      (r) => (r.SearchCaps ?? '').split(',').map((s) => s.trim()),
      (e: SourceError): string[] => {
        if (e.code === 'unreachable' || e.code === 'cancelled') throw e;
        return [];
      },
    );
    const any = caps.includes('*');
    this.searchBy = { title: any || caps.includes('dc:title'), kind: any || caps.includes('upnp:class') };
  }

  /** Folders first, then files, in the server's order (albums keep their track order). */
  async list(folder: { id: string; name?: string }, start = 0, signal?: AbortSignal): Promise<FolderPage> {
    return this.page(
      await this.call(
        'Browse',
        [['ObjectID', folder.id], ['BrowseFlag', 'BrowseDirectChildren'], ['Filter', '*'], ['StartingIndex', start], ['RequestedCount', PAGE], ['SortCriteria', '']],
        signal,
      ),
      start,
      folder.name,
    );
  }

  /** "Cast all": the files of one folder without its subfolders, up to `limit`. */
  async listAll(folder: { id: string; name?: string }, limit: number, signal?: AbortSignal): Promise<MediaItem[]> {
    const seen = new Map<string, MediaItem>();
    for (let start: number | null = 0; start !== null && seen.size < limit; ) {
      const page: FolderPage = await this.list(folder, start, signal);
      const before = seen.size;
      page.items.forEach((i) => seen.set(i.key, i));
      // A server that ignores StartingIndex would send the first page for ever.
      if (page.items.length > 0 && seen.size === before) break;
      start = page.next;
    }
    return [...seen.values()].slice(0, limit);
  }

  async search(text: string, kind?: MediaKind, start = 0, signal?: AbortSignal): Promise<FolderPage> {
    if (!this.canSearch) return { folders: [], items: [], next: null };
    const quoted = `"${text.replace(/[\\"]/g, '\\$&')}"`;
    const CLASS: Record<MediaKind, string> = { photo: 'imageItem', video: 'videoItem', audio: 'audioItem' };
    const ofKind = this.searchBy.kind ? `upnp:class derivedfrom "object.item${kind ? `.${CLASS[kind]}` : ''}" and ` : '';
    const page = this.page(
      await this.call(
        'Search',
        [['ContainerID', ROOT_FOLDER], ['SearchCriteria', `${ofKind}dc:title contains ${quoted}`], ['Filter', '*'], ['StartingIndex', start], ['RequestedCount', PAGE], ['SortCriteria', '']],
        signal,
      ),
      start,
    );
    return { ...page, items: kind ? page.items.filter((i) => i.kind === kind) : page.items };
  }

  /**
   * The same file with today's link: addresses saved in Favorites or a queue die when the server restarts. null = gone
   * (E-08), also when the server has given the number to another file.
   */
  async refresh(item: MediaItem, signal?: AbortSignal): Promise<MediaItem | null> {
    const o = await this.object(item, signal);
    const fresh = o && toMediaItem(o, this.place, item.folder);
    if (!o || !fresh || fresh.kind !== item.kind) return null;
    // Asked about one file, Kodi leaves the title empty and the size out: compare the file name in the link instead.
    const same = o.title ? o.title === item.name : lastSegment(fresh.uri) === lastSegment(item.uri);
    const known = Object.fromEntries(Object.entries(fresh).filter(([, v]) => v !== undefined));
    return same ? { ...item, ...known, name: item.name } : null;
  }

  /** Subtitles the server announces with the video. */
  async subtitles(item: MediaItem, signal?: AbortSignal): Promise<SidecarSubtitle[]> {
    const o = await this.object(item, signal);
    return (o?.captions ?? []).map((uri) => ({
      uri,
      name: `${item.name}.${/\.vtt\b/i.test(uri) ? 'vtt' : 'srt'}`,
      mime: /\.vtt\b/i.test(uri) ? 'text/vtt' : 'application/x-subrip',
    }));
  }

  private async object(item: MediaItem, signal?: AbortSignal): Promise<DidlObject | undefined> {
    const id = objectIdOf(item);
    if (id === undefined) return undefined;
    try {
      const r = await this.call(
        'Browse',
        [['ObjectID', id], ['BrowseFlag', 'BrowseMetadata'], ['Filter', '*'], ['StartingIndex', 0], ['RequestedCount', 0], ['SortCriteria', '']],
        signal,
      );
      return parseDidl(r.Result ?? '')[0];
    } catch (e) {
      if (e instanceof SourceError && e.code === 'notFound') return undefined;
      throw e;
    }
  }

  private page(r: Record<string, string>, start: number, folderName?: string): FolderPage {
    const objects = parseDidl(r.Result ?? '');
    // Counts what was sent, not what can be shown: skipped entries still take a place.
    const sent = Number(r.NumberReturned) || objects.length;
    const total = Number(r.TotalMatches) || 0; // 0 = the server does not know
    return {
      folders: objects.filter((o) => o.container).map((o) => ({ id: o.id, name: o.title || '…', count: o.childCount })),
      items: objects.filter((o) => !o.container).flatMap((o) => toMediaItem(o, this.place, folderName) ?? []),
      next: sent > 0 && (total === 0 || start + sent < total) ? start + sent : null,
    };
  }

  private async call(action: string, args: SoapArgs, signal?: AbortSignal): Promise<Record<string, string>> {
    try {
      return await soapCall(this.http, this.directory, action, args, { timeoutMs: BROWSE_MS, signal });
    } catch (e) {
      throw toSourceError(e);
    }
  }
}

export const mediaServers = new MediaServers(lanNetwork, lanHttp);
