import { boldParts } from '@/features/library/search';

import { Row } from '../Rows';
import { byLabel, draw } from '../testing';

it('S-06: found words are bold, the screen reader hears the name in one piece', async () => {
  const d = await draw(<Row title="Beach day.mp4" titleParts={boldParts('Beach day.mp4', 'beach')} onPress={() => undefined} />);
  expect(byLabel(d.all(), 'Beach day.mp4')).toBeDefined();
  const drawn = JSON.stringify(d.all().map((n) => n.props.style));
  expect(drawn).toContain('Figtree-Bold');
  expect(drawn).toContain('Figtree-Medium');
  await d.unmount();
});
