/** `npm run test:speed`. */
import { gridRows } from '../rows';

it('months of 5,000 photos', () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ key: `p${i}`, kind: 'photo' as const, source: 'library' as const, uri: '', name: '', modifiedAt: 1_790_000_000_000 - i * 43_200_000 }));
  const times = Array.from({ length: 7 }, () => {
    const t = performance.now();
    gridRows(many, 'newest');
    return performance.now() - t;
  });
  expect(Math.min(...times)).toBeLessThan(50);
});
