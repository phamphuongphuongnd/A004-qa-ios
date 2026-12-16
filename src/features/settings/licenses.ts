/**
 * "Open-source licenses" (S-28), pattern: A001 `src/features/privacy/licenses.ts`. The tests compare the list with
 * package.json, node_modules and the Gradle files: a new library cannot be left out.
 */
export interface LicenseEntry {
  name: string;
  license: string;
}

const MIT = ['@shopify/flash-list', 'expo', 'expo-application', 'expo-audio', 'expo-build-properties', 'expo-constants', 'expo-crypto', 'expo-dev-client', 'expo-document-picker', 'expo-file-system', 'expo-font', 'expo-haptics', 'expo-image', 'expo-image-manipulator', 'expo-intent-launcher', 'expo-keep-awake', 'expo-linking', 'expo-media-library', 'expo-navigation-bar', 'expo-router', 'expo-secure-store', 'expo-share-intent', 'expo-splash-screen', 'expo-sqlite', 'expo-status-bar', 'expo-system-ui', 'expo-video', 'fast-xml-parser', 'i18next', 'qrcode-generator', 'react', 'react-dom', 'react-i18next', 'react-native', 'react-native-gesture-handler', 'react-native-google-cast', 'react-native-safe-area-context', 'react-native-screens', 'react-native-svg', 'react-native-worklets'];

export const LIBRARIES: readonly LicenseEntry[] = [
  ...MIT.map((name) => ({ name, license: 'MIT' })),
  { name: 'drizzle-orm', license: 'Apache-2.0' },
  { name: 'lucide-react-native', license: 'ISC' },
].sort((a, b) => a.name.localeCompare(b.name, 'en'));

/** Inside the Android app through modules/tvbeam-smb, inside the iPhone app through react-native-google-cast. */
export const NATIVE_LIBRARIES: readonly LicenseEntry[] = [
  { name: 'smbj', license: 'Apache-2.0' },
  { name: 'asn-one', license: 'Apache-2.0' },
  { name: 'Bouncy Castle', license: 'Bouncy Castle Licence' },
  { name: 'mbassador', license: 'MIT' },
  { name: 'slf4j-api', license: 'MIT' },
  { name: 'PromisesObjC', license: 'Apache-2.0' },
];
export const FONTS: readonly LicenseEntry[] = [{ name: 'Figtree', license: 'SIL Open Font License 1.1' }];

export const ALL_LICENSES: readonly LicenseEntry[] = [...LIBRARIES, ...NATIVE_LIBRARIES, ...FONTS];
