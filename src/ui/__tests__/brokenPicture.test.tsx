import { act } from 'react';

import type { MediaItem } from '@/media/types';

import { Cover, MediaTile, Thumb } from '../Media';
import { draw, type Node } from '../testing';

jest.mock('expo-router', () => ({}));

const song = { key: 's', kind: 'audio', source: 'library', uri: 'content://song', name: 'Morning Light', thumbUri: 'content://media/external/audio/albumart/7' } as MediaItem;
const pictures = (all: Node[]) => all.filter((n) => n.type === 'ViewManagerAdapter_ExpoImage');
const icons = (all: Node[]) => all.filter((n) => n.type?.includes('Svg') || n.type === 'RNSVGSvgView').length;

it('a song whose cover cannot be loaded shows the note, not an empty box; the next song is not affected', async () => {
  const d = await draw(<Thumb item={song} />);
  expect(pictures(d.all())).toHaveLength(1);
  const before = icons(d.all());
  await act(async () => pictures(d.all())[0]!.props.onError({ nativeEvent: { error: 'gone' } }));
  expect(pictures(d.all())).toHaveLength(0);
  expect(icons(d.all())).toBeGreaterThan(before);
  await d.update(<Thumb item={{ ...song, key: 't', thumbUri: 'content://media/external/audio/albumart/8' }} />);
  expect(pictures(d.all())).toHaveLength(1);
  await d.unmount();
});

it('a tile and a cover do the same', async () => {
  const tile = await draw(<MediaTile item={song} width={100} onPress={() => undefined} />);
  await act(async () => pictures(tile.all())[0]!.props.onError({ nativeEvent: { error: 'gone' } }));
  expect(pictures(tile.all())).toHaveLength(0);
  await tile.unmount();
  const cover = await draw(<Cover uris={['a', 'b']} width={100} />);
  expect(pictures(cover.all())).toHaveLength(1);
  await act(async () => pictures(cover.all())[0]!.props.onError({ nativeEvent: { error: 'gone' } }));
  expect(pictures(cover.all()).map((n) => n.props.source)).toEqual([[{ uri: 'b' }]]); // the next picture stands in for it
  await act(async () => pictures(cover.all())[0]!.props.onError({ nativeEvent: { error: 'gone' } }));
  expect(pictures(cover.all())).toHaveLength(0);
  await cover.unmount();
});
