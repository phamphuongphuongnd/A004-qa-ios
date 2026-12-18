import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { View } from 'react-native';

import { Screen } from '../Screen';
import { byId, draw, flat, type Node } from '../testing';

jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, useIsFocused: () => true, usePathname: () => '/' }));
jest.mock('../MiniPlayer', () => ({ MiniPlayer: () => null, useMiniSpace: () => 0 }));

const LIMIT = { width: '100%', maxWidth: 640, alignSelf: 'center' };
const within = (n: Node, id: string): boolean => n.props.testID === id || !!n.children?.some((c) => typeof c !== 'string' && within(c, id));

it('on a tablet a narrow screen keeps its content 640 wide in the middle, a list as well as a page that scrolls; others fill it', async () => {
  const limited = async (props: object) => {
    const d = await draw(
      <Screen {...props}>
        <View testID="inside" />
      </Screen>,
      { width: 1280, height: 800 },
    );
    expect(byId(d.all(), 'inside')).toBeTruthy();
    const found = d.all().filter((n) => within(n, 'inside')).some((n) => [n.props.style, n.props.contentContainerStyle].some((s) => flat(s).maxWidth === LIMIT.maxWidth && flat(s).alignSelf === 'center' && flat(s).width === '100%'));
    await d.unmount();
    return found;
  };
  expect([await limited({ narrow: true }), await limited({ narrow: true, scroll: true }), await limited({}), await limited({ scroll: true })]).toEqual([true, true, false, false]);
});

/** `<Screen …>` of these pages hold rows: without `narrow` they ran from edge to edge on a 1280 dp tablet (17/12). */
it.each([
  ['saved/PlaylistScreen.tsx', 2],
  ['saved/SavedScreen.tsx', 1],
  ['settings/SettingsScreen.tsx', 1],
  ['settings/SavedTvsScreen.tsx', 1],
  ['settings/TroubleshootingScreen.tsx', 1],
  ['player/queue/QueueScreen.tsx', 1],
  ['player/slideshow/MusicPicker.tsx', 1],
  ['network/Folder.tsx', 1],
  ['network/FolderForm.tsx', 1],
])('%s is narrow', (file, times) => {
  const code = readFileSync(join(__dirname, '../../features', file), 'utf8');
  expect(code.match(/<(Screen|Frame)\b[^>]*?\snarrow\b/g)).toHaveLength(times);
});
