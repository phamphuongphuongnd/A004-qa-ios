import { Platform } from 'react-native';

/**
 * Platform flags read once at module load. `Platform.OS` is a getter: calling it while rendering showed up as ~22 ms
 * self time of `get Platform` in the Hermes profile of S-07 on the A13 (every Txt, dialog layer, sheet…). The platform
 * never changes while the app runs, so components use these constants instead.
 */
export const IS_IOS = Platform.OS === 'ios';
export const IS_ANDROID = Platform.OS === 'android';
