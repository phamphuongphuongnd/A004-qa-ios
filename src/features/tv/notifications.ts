/** The one question about notifications (product.md §6): Android 13 and later, right before the first casting, once. */
import { PermissionsAndroid, Platform } from 'react-native';

import { db, getSetting, setSettings } from '@/db';

const PERMISSION = 'android.permission.POST_NOTIFICATIONS';

export async function shouldExplainNotifications(): Promise<boolean> {
  if (Platform.OS !== 'android' || Platform.Version < 33 || getSetting(db, 'notificationsAsked')) return false;
  try {
    return !(await PermissionsAndroid.check(PERMISSION));
  } catch {
    return false;
  }
}

/** "Continue" = the system's question follows. Whatever the answer, casting goes on and nobody asks again. */
export async function answerNotifications(wants: boolean): Promise<void> {
  setSettings(db, { notificationsAsked: true });
  if (wants) await PermissionsAndroid.request(PERMISSION).catch(() => undefined);
}
