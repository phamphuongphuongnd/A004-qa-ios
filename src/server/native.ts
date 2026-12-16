import { requireNativeModule } from 'expo';

export type NativePageEvent = { page: number } & ({ type: 'open'; ip: string } | { type: 'message'; json: string } | { type: 'close' });

/** modules/tvbeam-server (Kotlin, Swift). */
export interface NativeServer {
  /** The phone's LAN address now; null without Wi-Fi (or cable, or hotspot). */
  lanIp(): string | null;
  start(token: string): Promise<{ ip: string; port: number } | null>;
  stop(): Promise<boolean>;
  publish(file: { id: string; mime: string; uri?: string; sizeBytes?: number; text?: string; headers: Record<string, string> }): void;
  unpublish(id: string): void;
  openPage(page: number, code: string, html: string, busyHtml: string | null): void;
  sendToPage(json: string): void;
  closePage(): void;
  addListener(event: 'onFetch', listener: (e: { id: string; bytesSent: number; done: boolean }) => void): { remove(): void };
  addListener(event: 'onPage', listener: (e: NativePageEvent) => void): { remove(): void };
}

export const nativeServer = () => requireNativeModule<NativeServer>('TvbeamServer');
