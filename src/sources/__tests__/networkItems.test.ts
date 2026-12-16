import type { MediaItem } from '@/media/types';
import { SourceError, type SidecarSubtitle } from '@/net/sourceError';

import type { MediaServerBrowser } from '../mediaServer';
import { createNetworkItems, type NetworkItemsDeps } from '../networkItems';

jest.mock('expo-secure-store', () => ({}));

const live = () => new AbortController().signal;
const film: MediaItem = { key: 'mediaServer:u1/5', kind: 'video', source: 'mediaServer', sourceId: 'u1', uri: 'http://old/film.mp4', name: 'Film' };
const share: MediaItem = { key: 'smb:f1/Film.mkv', kind: 'video', source: 'smb', sourceId: 'f1', uri: 'smb://f1/Film.mkv', name: 'Film.mkv' };
const sub = (name: string, language?: string): SidecarSubtitle => ({ uri: `smb://f1/${name}`, name, mime: 'text/srt', language });

function setup(browser: Partial<Record<'refresh' | 'subtitles', jest.Mock>> = {}, subs: SidecarSubtitle[] = []) {
  const open = jest.fn(async () => browser as unknown as MediaServerBrowser);
  const mount = jest.fn(async () => {});
  const row = { id: 'f1', name: 'NAS', host: 'h', share: 's', path: '', userName: null };
  const deps: NetworkItemsDeps = { servers: { open }, smb: { mount, subtitles: async () => subs }, folder: (id) => (id === 'f1' ? row : undefined) };
  return { items: createNetworkItems(deps), open, mount };
}

it('gives a saved film its new link and keeps the server open', async () => {
  const { items, open } = setup({ refresh: jest.fn(async (i: MediaItem) => ({ ...i, uri: 'http://new/film.mp4' })) });
  expect((await items.resolveSource(film, live())).uri).toBe('http://new/film.mp4');
  await items.resolveSource(film, live());
  expect(open).toHaveBeenCalledTimes(1);
});

it('looks for a server again when it restarted, but only once', async () => {
  const off = new SourceError('unreachable');
  const refresh = jest.fn().mockResolvedValueOnce(film).mockRejectedValueOnce(off).mockResolvedValueOnce(film).mockRejectedValue(off);
  const { items, open } = setup({ refresh });
  await items.resolveSource(film, live());
  expect(await items.resolveSource(film, live())).toBe(film);
  expect(open).toHaveBeenCalledTimes(2);
  await expect(items.resolveSource(film, live())).rejects.toMatchObject({ name: 'MediaError', code: 'offline' });
  expect(open).toHaveBeenCalledTimes(3);
});

it('tells a file that is gone from a server that is off', async () => {
  await expect(setup({ refresh: jest.fn(async () => null) }).items.resolveSource(film, live())).rejects.toMatchObject({ code: 'notFound' });
  const { items, open } = setup();
  open.mockRejectedValue(new SourceError('unreachable'));
  await expect(items.resolveSource(film, live())).rejects.toMatchObject({ code: 'offline' });
  await expect(setup().items.resolveSource({ ...share, sourceId: 'removed' }, live())).rejects.toMatchObject({ code: 'notFound' });
});

it('signs in to the network folder first; leaves the files of the phone alone', async () => {
  const { items, mount, open } = setup();
  expect(await items.resolveSource(share, live())).toBe(share);
  expect(mount).toHaveBeenCalledTimes(1);
  const own: MediaItem = { ...share, source: 'library' };
  expect(await items.resolveSource(own, live())).toBe(own);
  expect([mount.mock.calls.length, open.mock.calls.length]).toEqual([1, 0]);
});

it('turns on only subtitles that belong to this film', async () => {
  const pick = async (...subs: SidecarSubtitle[]) => (await setup({}, subs).items.findSubtitleFile(share, live()))?.name;
  expect(await pick(sub('film.srt'), sub('Film.vi.srt', 'vi'))).toBe('film.srt');
  expect(await pick(sub('Film 2.srt'), sub('Film.vi.srt', 'vi'))).toBe('Film.vi.srt');
  expect(await pick(sub('Film 2.srt'))).toBeUndefined();
});

it('never stops a film because of subtitles', async () => {
  const broken = setup({ subtitles: jest.fn().mockRejectedValue(new SourceError('unreachable')) }).items;
  expect(await broken.findSubtitleFile(film, live())).toBeNull();
  const fine = setup({ subtitles: jest.fn(async () => [sub('Film.srt')]) }).items;
  expect((await fine.findSubtitleFile(film, live()))?.name).toBe('Film.srt');
  expect(await fine.findSubtitleFile({ ...film, kind: 'photo' }, live())).toBeNull();
});
