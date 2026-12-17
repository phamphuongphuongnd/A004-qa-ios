/** The three files "Test my TV" sends, made by qa/media/make.py and packed with the app (1.3 MB). */
import { Asset } from 'expo-asset';

import { t } from '@/i18n';
import type { MediaItem, MediaKind } from '@/media/types';

const FILES = {
  photo: { file: require('../../../assets/test-tv/photo.jpg') as number, mime: 'image/jpeg', width: 1920, height: 1080 },
  video: { file: require('../../../assets/test-tv/video.mp4') as number, mime: 'video/mp4', width: 1280, height: 720, durationMs: 8_000 },
  audio: { file: require('../../../assets/test-tv/sound.mp3') as number, mime: 'audio/mpeg', durationMs: 6_000 },
} as const;
const NAME = { photo: 'casting:s22.items.photo', video: 'casting:s22.items.video', audio: 'casting:s22.items.sound' } as const;

export type TestMedia = Record<MediaKind, MediaItem>;

/** Copied out of the app package the first time: the phone's server reads real files only. Rejects when the disk is full. */
export async function loadTestMedia(): Promise<TestMedia> {
  const of = async (kind: MediaKind): Promise<MediaItem> => {
    const { file, ...about } = FILES[kind];
    const asset = await Asset.fromModule(file).downloadAsync();
    if (!asset.localUri) throw new Error(`no test file: ${kind}`);
    return { key: `test:${kind}`, kind, source: 'files', uri: asset.localUri, name: t(NAME[kind]), ...about };
  };
  const [photo, video, audio] = await Promise.all([of('photo'), of('video'), of('audio')]);
  return { photo, video, audio };
}
