import type { MediaItem } from '@/media/types';

import { itemStillKnown } from '../files';

const mockExists = jest.fn<Promise<string>, [string]>();
jest.mock('../native', () => ({ isIos: false, nativeLibrary: () => ({ exists: (uri: string) => mockExists(uri) }) }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('@/media/reader', () => ({ withReader: jest.fn() }));

const drive = { key: 'k', kind: 'video', source: 'files', uri: 'content://com.google.android.apps.docs.storage/document/1', name: 'film.mp4' } as MediaItem;

it('asks the owner of the file by its address, and passes the answer on', async () => {
  mockExists.mockResolvedValueOnce('gone').mockResolvedValueOnce('yes');
  expect(await itemStillKnown(drive)).toBe('gone');
  expect(await itemStillKnown({ ...drive, uri: 'ph://ABC/L0/001' })).toBe('yes');
  expect(mockExists.mock.calls).toEqual([[drive.uri], ['ph://ABC/L0/001']]);
});

it('an old build without the function, or a failure: not known, never "gone" (nothing is removed by a guess)', async () => {
  mockExists.mockRejectedValueOnce(new Error('not a function'));
  expect(await itemStillKnown(drive)).toBe('unknown');
});
