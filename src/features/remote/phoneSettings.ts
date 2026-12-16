/** "Open Wi-Fi settings" of E-01 and "Open settings" when the phone keeps the app off the local network. */
import { ActivityAction, startActivityAsync } from 'expo-intent-launcher';
import { Linking } from 'react-native';

import { IS_ANDROID } from '@/ui/platform';

/** iPhone has no link to its Wi-Fi page: the app's own settings are as near as it lets an app go. */
export async function openWifiSettings(): Promise<void> {
  if (IS_ANDROID) {
    try {
      await startActivityAsync(ActivityAction.WIFI_SETTINGS);
      return;
    } catch {
      // Some makers took this page out.
    }
  }
  await openAppSettings();
}

export const openAppSettings = (): Promise<void> => Linking.openSettings().catch(() => undefined);
