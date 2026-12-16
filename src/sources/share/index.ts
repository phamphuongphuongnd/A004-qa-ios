/** "Share to TVBeam" from another app (S-05): photos, videos, music, one or many. */
import ShareIntentModule from 'expo-share-intent/build/ExpoShareIntentModule';
import { sort, type OpenedFiles } from '../files';
import { isIos, nativeLibrary } from '../native';
import { iosShareEntries } from './iosPayload';

/**
 * Calls back with each share once: the one that started the app, and those that come while it runs. `linkingUrl` (iPhone)
 * = the address the app was opened with, from expo-linking's useLinkingURL; pass every new one to `iosShareUrl`.
 */
export function onShare(listener: (files: OpenedFiles) => void): () => void {
  if (isIos) {
    const sub = ShareIntentModule?.addListener('onChange', (e) => {
      const files = sort('shared', iosShareEntries(e.value));
      if (files.items.length || files.refused) listener(files);
    });
    return () => sub?.remove();
  }
  let live = true;
  const take = async () => {
    const files = sort('shared', await nativeLibrary().takeShare());
    if (live && (files.items.length || files.refused)) listener(files);
  };
  const sub = nativeLibrary().addListener('onShare', () => void take());
  void take();
  return () => {
    live = false;
    sub.remove();
  };
}

/** iPhone: the share extension opens the app with `tvbeam://dataUrl=…`. True when it was such an address. */
export function iosShareUrl(url: string): boolean {
  if (!isIos || !url.includes('://dataUrl=')) return false;
  ShareIntentModule?.getShareIntent(url);
  return true;
}
