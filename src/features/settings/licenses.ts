/** "Open-source licenses" (S-28). The list is made from the installed packages: `node scripts/make-licenses.mjs`. */
import list from './licenses.json';

export interface LicenseEntry {
  name: string;
  license: string;
}

/** Libraries of package.json, what is inside the Android and iPhone parts, the font. */
export const LICENSES: { npm: readonly LicenseEntry[]; native: readonly LicenseEntry[]; fonts: readonly LicenseEntry[] } = list;
export const ALL_LICENSES: readonly LicenseEntry[] = [...LICENSES.npm, ...LICENSES.native, ...LICENSES.fonts];
