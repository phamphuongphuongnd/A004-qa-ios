/** An address the phone itself can open for S-19 and Details: files on the phone as they are, network items by way of their source. */
import { db, getNetworkFolder } from '@/db';
import { mimeOf } from '@/media/mime';
import { photoForTv } from '@/media/photo';
import type { MediaItem } from '@/media/types';
import { fileServer } from '@/server';
import { mediaServers } from '@/sources/mediaServer';
import { createNetworkItems } from '@/sources/networkItems';
import { smb } from '@/sources/smb';
import { cast } from '@/state';

export interface PhoneSource {
  uri: string;
  release(): void;
}

let network: ReturnType<typeof createNetworkItems> | null = null;
const items = () => (network ??= createNetworkItems({ servers: mediaServers, smb, folder: (id) => getNetworkFolder(db, id) }));

export const isOnPhone = (item: MediaItem) => item.source !== 'smb' && item.source !== 'mediaServer';

/** Network folders have no address a player or a picture view knows: a photo becomes a JPEG here, a film comes through our own server. */
export async function phoneSource(item: MediaItem, signal: AbortSignal): Promise<PhoneSource> {
  if (isOnPhone(item)) return { uri: item.uri, release: () => undefined };
  const fresh = await items().resolveSource(item, signal);
  if (item.source === 'mediaServer') return { uri: fresh.uri, release: () => undefined };
  if (item.kind === 'photo') {
    const photo = await photoForTv(fresh, 'high', 0, signal);
    return { uri: photo.uri, release: photo.discard };
  }
  const server = fileServer();
  await server.start();
  const url = server.publish({ mime: mimeOf(item.name, item.mime) ?? 'video/mp4', body: { uri: fresh.uri, sizeBytes: item.sizeBytes }, fileName: item.name });
  return {
    uri: url,
    release: () => {
      server.unpublish(url);
      // Nobody casts: nothing of the phone stays open to the Wi-Fi.
      if (cast().getSnapshot().phase === 'disconnected') void server.stop();
    },
  };
}
