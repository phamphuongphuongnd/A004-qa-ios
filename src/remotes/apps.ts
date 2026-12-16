/**
 * "Popular apps. Some may not be on this TV." (S-23) for TVs that do not tell their list. Ids come from other open
 * projects' docs (docs/lanes/L5.md), none from the makers: to be tried on real TVs. Several ids = the app was published again.
 */
import type { RemoteApp, RemoteBrand } from './types';

const IDS: { name: string; samsung: string[]; lg: string[]; androidtv: string[] }[] = [
  { name: 'YouTube', samsung: ['111299001912'], lg: ['youtube.leanback.v4'], androidtv: ['https://www.youtube.com'] },
  { name: 'Netflix', samsung: ['3201907018807', '11101200001'], lg: ['netflix'], androidtv: ['netflix://'] },
  { name: 'Prime Video', samsung: ['3201910019365', '3201512006785'], lg: ['amazon'], androidtv: ['https://app.primevideo.com'] },
  { name: 'Disney+', samsung: ['3201901017640'], lg: ['com.disney.disneyplus-prod'], androidtv: ['https://www.disneyplus.com'] },
  { name: 'Spotify', samsung: ['3201606009684'], lg: ['spotify-beehive'], androidtv: ['spotify://'] },
  { name: 'Plex', samsung: ['3201512006963'], lg: ['cdp-30'], androidtv: ['plex://'] },
];

export const popularApps = (brand: RemoteBrand): RemoteApp[] => IDS.map((a) => ({ id: a[brand][0]!, name: a.name }));
/** Every id the app is known by, the given one first. */
export const idsOf = (brand: RemoteBrand, app: RemoteApp): string[] => IDS.find((a) => a[brand].includes(app.id))?.[brand] ?? [app.id];

export const sortedApps = (apps: RemoteApp[]): RemoteApp[] => [...apps].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
