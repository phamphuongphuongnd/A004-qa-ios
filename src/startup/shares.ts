import * as Linking from 'expo-linking';

import { listenForShares } from '@/features/library/shared';
import { iosShareUrl } from '@/sources/share';

/**
 * S-05: files another app shares, from the start of the app to its end. On the iPhone they come as an address. Listened
 * to as events, not by `useLinkingURL`: sharing the same photo twice gives the same address twice.
 */
export function startShares(): () => void {
  const stop = listenForShares();
  const first = Linking.getLinkingURL();
  if (first) iosShareUrl(first);
  const sub = Linking.addEventListener('url', ({ url }) => void iosShareUrl(url));
  return () => {
    stop();
    sub.remove();
  };
}
