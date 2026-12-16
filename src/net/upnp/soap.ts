import type { LanHttp } from '../http';
import type { UpnpService } from './device';
import { child, childText, decodeXmlBytes, elementNames, escapeXml, parseXml, textOf } from './xml';

/** The device understood the request and said no. `code` 0 = an HTTP error without a UPnP fault inside. */
export class UpnpError extends Error {
  constructor(
    readonly code: number,
    readonly httpStatus: number,
    description: string,
  ) {
    super(`UPnP ${code || `HTTP ${httpStatus}`} ${description}`.trim());
    this.name = 'UpnpError';
  }
}

export type SoapArgs = readonly (readonly [name: string, value: string | number])[];

/** Argument order matters to some TVs: pass them in the order of the service description. */
export function soapEnvelope(serviceType: string, action: string, args: SoapArgs): string {
  const body = args.map(([k, v]) => `<${k}>${escapeXml(String(v))}</${k}>`).join('');
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${escapeXml(serviceType)}">${body}</u:${action}></s:Body></s:Envelope>`
  );
}

/** Out arguments of an answer; throws UpnpError for a fault (some devices send it with status 200). */
export function parseSoap(status: number, xml: string): Record<string, string> {
  const body = child(parseXml(xml) ?? undefined, 'Envelope', 'Body');
  const fault = child(body, 'Fault');
  if (fault !== undefined) {
    const e = child(fault, 'detail', 'UPnPError');
    throw new UpnpError(Number(childText(e, 'errorCode')) || 0, status, childText(e, 'errorDescription') || childText(fault, 'faultstring'));
  }
  if (status >= 400) throw new UpnpError(0, status, '');
  const answer = child(body, elementNames(body)[0] ?? '');
  return Object.fromEntries(elementNames(answer).map((name) => [name, textOf(child(answer, name))]));
}

export async function soapCall(
  http: LanHttp,
  service: UpnpService,
  action: string,
  args: SoapArgs,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<Record<string, string>> {
  const r = await http({
    method: 'POST',
    url: service.controlUrl,
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${service.type}#${action}"` },
    body: soapEnvelope(service.type, action, args),
    ...options,
  });
  return parseSoap(r.status, decodeXmlBytes(r.body));
}
