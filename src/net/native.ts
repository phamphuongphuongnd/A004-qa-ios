import { NativeModule, requireOptionalNativeModule } from 'expo';

export interface NativeWifi {
  connected: boolean;
  ip?: string;
  /** Network part of the address in bits, e.g. 24. */
  prefix?: number;
  networkId?: string;
  open?: boolean;
}

type Events = {
  onWifiChange(state: NativeWifi): void;
  onSsdp(event: { id: number; text: string; ip: string }): void;
  onMdns(event: {
    id: number;
    service: { name: string; type: string; ip: string; port: number; txt: Record<string, string> };
  }): void;
};

/** modules/tvbeam-net. Jobs with an id run until `…Stop(id)` / `httpAbort(id)`. */
export declare class TVBeamNetNative extends NativeModule<Events> {
  wifi(): NativeWifi;
  localNetworkAllowed(): Promise<boolean>;
  ssdpSearch(id: number, targets: string[], host: string | null): Promise<void>;
  ssdpStop(id: number): void;
  mdnsBrowse(id: number, type: string): Promise<void>;
  mdnsStop(id: number): void;
  http(
    id: number,
    method: string,
    url: string,
    headers: Record<string, string>,
    body: string | null,
    timeoutMs: number,
  ): Promise<Uint8Array>;
  httpAbort(id: number): void;
}

/** null in Jest and on the web. */
export const native = requireOptionalNativeModule<TVBeamNetNative>('TVBeamNet');
