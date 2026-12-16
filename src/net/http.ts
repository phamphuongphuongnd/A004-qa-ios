/**
 * HTTP to devices on the LAN, through modules/tvbeam-net instead of `fetch`: it leaves by the Wi-Fi network (Android
 * makes mobile data the default when the Wi-Fi has no internet), keeps header names as written (old TVs want
 * `SOAPAction`) and hands back the raw bytes, because the encoding has to be guessed.
 */
export interface LanRequest {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}
export interface LanResponse {
  status: number;
  body: Uint8Array;
}
export type LanHttp = (request: LanRequest) => Promise<LanResponse>;

/** `refused` = the address answers but nothing listens there; `unreachable` = no route, reset, not HTTP… */
export type LanHttpErrorKind = 'timeout' | 'refused' | 'unreachable' | 'aborted';
export class LanHttpError extends Error {
  constructor(
    readonly kind: LanHttpErrorKind,
    message?: string,
  ) {
    super(message ?? kind);
    this.name = 'LanHttpError';
  }
}
