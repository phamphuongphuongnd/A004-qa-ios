/** S-28 Privacy & about without a look. */
import { Linking } from 'react-native';

import { t } from '@/i18n';

/** The public page (GitHub Pages). Empty until it is online: then the row "Privacy policy" is not drawn. */
export const PRIVACY_URL = '';

/** The four lines with ✓. */
export const promises = (): string[] => [t('settings:s28.direct'), t('settings:s28.account'), t('settings:s28.ads'), t('settings:s28.data')];
export const openPrivacyPolicy = (): void => void Linking.openURL(PRIVACY_URL).catch(() => undefined);
