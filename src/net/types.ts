/** LAN helpers behind modules/tvbeam-net (lane L2): used by targets/dlna, remotes, sources/mediaServer. Owner: coordinator. */
export interface WifiState {
  connected: boolean;
  ip?: string;
  /** Changes when the phone joins another network (E-03); opaque, never shown. */
  networkId?: string;
  /**
   * true = a Wi-Fi without a password ("public Wi-Fi", S-10); false = it has one. Left out = not known, never guessed:
   * iPhone (needs an entitlement of its own), Android before 12, a cable. Read without the location permission.
   */
  open?: boolean;
}

export interface SsdpAnswer {
  /** Lower-cased header names. */
  headers: Record<string, string>;
  ip: string;
}

export interface MdnsService {
  name: string;
  type: string;
  ip: string;
  port: number;
  txt: Record<string, string>;
}

export interface LanNetwork {
  wifi(): Promise<WifiState>;
  onWifiChange(listener: (state: WifiState) => void): () => void;
  /** false = the system refuses local network traffic: check BEFORE searching, sockets just hang (product.md §6). */
  localNetworkAllowed(): Promise<boolean>;
  /** false on iPhone without the multicast entitlement (docs/adr/0002). */
  readonly ssdpAvailable: boolean;
  ssdpSearch(searchTargets: string[], onAnswer: (answer: SsdpAnswer) => void, signal: AbortSignal): Promise<void>;
  mdnsBrowse(type: string, onFound: (service: MdnsService) => void, signal: AbortSignal): Promise<void>;
}
