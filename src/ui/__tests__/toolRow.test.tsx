import { t } from '@/i18n';

import { ToolButton, ToolRow } from '../Button';
import { byLabel, draw, flat } from '../testing';
import { slackPad } from '../Txt';

let mockScale = 1;
jest.mock('expo-router', () => ({}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ width: 360, height: 800, scale: 3, fontScale: mockScale }) }));

/** Every label a `<ToolButton>` has: S-12, S-16, S-23, and the bar while choosing several (S-02, S-20). */
const labels = () => [
  t('player:s12.queue'), t('player:s12.subtitles'), t('player:s12.sleepTimer'), t('player:s14.left', { minutes: 120 }), t('player:s14.endOfItem'),
  t('player:s16.rotate'), t('player:s16.secondsEach', { seconds: 60 }), t('player:s16.music'),
  t('remote:s23.tools.touchpad'), t('remote:s23.tools.buttons'), t('remote:s23.tools.keyboard'), t('remote:s23.tools.apps'), t('remote:s23.tools.numbers'),
  t('menu.addToQueue'), t('menu.addToPlaylist'), t('menu.favorite'), t('menu.removeFavorite'),
];
/** Width of a word in Figtree 600 at size 1, measured with the font file. Words of four letters and less are never the widest. */
const EM: Record<string, number> = {
  Queue: 3.02, Subtitles: 4.05, Sleep: 2.54, timer: 2.42, Rotate: 3.08, Music: 2.68, Touchpad: 4.54, Buttons: 3.57, Keyboard: 4.4, Numbers: 4.17, queue: 2.82, playlist: 3.26, Remove: 3.73, favorite: 3.59, Favorite: 3.75, current: 3.34,
};
const widest = (label: string) =>
  Math.max(
    ...label.split(' ').map((w) => {
      if (!(w in EM) && w.length > 4) throw new Error(`measure "${w}" in Figtree 600 and add it`);
      return EM[w] ?? w.length * 0.6;
    }),
  );
const row = (names: readonly string[]) => (
  <ToolRow>
    {names.map((label) => (
      <ToolButton key={label} icon="queue" label={label} onPress={() => undefined} />
    ))}
  </ToolRow>
);

it('no label of a tool is broken inside a word, at any text size, also when the size changes with the screen open', async () => {
  const names = labels();
  mockScale = 1;
  const d = await draw(row(names));
  for (const scale of [1, 1.1, 1.15, 1.3, 1.6, 1.8, 2]) {
    mockScale = scale;
    await d.update(row(names));
    const broken = names.filter((l) => flat(byLabel(d.all(), l)!.props.style).minWidth < widest(l) * 12 * scale + slackPad(l, 12, scale));
    expect([scale, broken]).toEqual([scale, []]);
  }
  // 200 %: two beside each other on a 320 dp phone, not three on one of 360 dp.
  const { minWidth, flexBasis } = flat(byLabel(d.all(), names[0]!)!.props.style);
  expect([minWidth * 2 <= 288, minWidth * 3 > 360]).toEqual([true, true]);
  // React Native would keep the first flexBasis for as long as the view lives.
  expect(flexBasis).toBe(0);
  await d.unmount();
});
