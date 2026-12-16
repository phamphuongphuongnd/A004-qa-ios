import { childText, children, parseXml, child, type XmlNode } from './xml';
import { resolveUrl, urlParts } from './url';

export interface UpnpService {
  type: string;
  controlUrl: string;
  scpdUrl?: string;
}
export interface UpnpDevice {
  type: string;
  udn: string;
  name: string;
  brand?: string;
  model?: string;
  services: UpnpService[];
}

function readDevice(node: XmlNode, base: string, found: UpnpDevice[]): void {
  const type = childText(node, 'deviceType');
  const udn = childText(node, 'UDN');
  const services: UpnpService[] = [];
  for (const s of children(child(node, 'serviceList'), 'service')) {
    const serviceType = childText(s, 'serviceType');
    const control = childText(s, 'controlURL');
    const scpd = childText(s, 'SCPDURL');
    if (!serviceType || !control) continue;
    services.push({
      type: serviceType,
      controlUrl: resolveUrl(base, control),
      scpdUrl: scpd ? resolveUrl(base, scpd) : undefined,
    });
  }
  if (type && udn) {
    const model = childText(node, 'modelName');
    const brand = childText(node, 'manufacturer');
    found.push({
      type,
      udn,
      name: childText(node, 'friendlyName') || model || brand || 'TV',
      brand: brand || undefined,
      model: model || undefined,
      services,
    });
  }
  for (const inner of children(child(node, 'deviceList'), 'device')) readDevice(inner, base, found);
}

/**
 * Every device in a description, embedded ones included. `URLBase` is used only when it names the host that answered:
 * boxes with several network cards (or a stale address) write one the phone cannot reach.
 */
export function parseDeviceDescription(xml: string, location: string): UpnpDevice[] {
  const root = child(parseXml(xml) ?? undefined, 'root');
  if (!root) return [];
  const urlBase = childText(root, 'URLBase');
  const base = urlBase && urlParts(urlBase)?.host === urlParts(location)?.host ? urlBase : location;
  const found: UpnpDevice[] = [];
  for (const d of children(root, 'device')) readDevice(d, base, found);
  return found;
}

/** `urn:schemas-upnp-org:device:MediaRenderer:2` is a MediaRenderer too: compare without the version. */
export function isKind(urn: string, name: string): boolean {
  return new RegExp(`:(?:device|service):${name}(?::\\d+)?$`, 'i').test(urn.trim());
}
export function serviceOf(device: UpnpDevice, name: string): UpnpService | undefined {
  return device.services.find((s) => isKind(s.type, name));
}
