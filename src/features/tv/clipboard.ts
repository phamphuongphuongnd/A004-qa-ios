/** "Copy link", "Copy result". React Native still carries the module, only its JS name is on the way out. */
import { Platform, TurboModuleRegistry, type TurboModule } from 'react-native';

import { t } from '@/i18n';
import { showToast } from '@/ui';

interface Clipboard extends TurboModule {
  setString(text: string): void;
}

export function copy(text: string): void {
  TurboModuleRegistry.get<Clipboard>('Clipboard')?.setString(text);
  // Android 13 and later says so itself.
  if (Platform.OS !== 'android' || Platform.Version < 33) showToast(t('toast.copied'));
}
