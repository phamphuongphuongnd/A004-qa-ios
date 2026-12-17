import { redirectSystemPath } from '../../../app/+native-intent';
import { startShares } from '../shares';

const mockUrl = { first: 'tvbeam://dataUrl=key' as string | null, on: undefined as undefined | ((e: { url: string }) => void) };
const mockShareUrl = jest.fn();
const mockStop = jest.fn();
jest.mock('expo-linking', () => ({
  getLinkingURL: () => mockUrl.first,
  addEventListener: (_: string, on: (e: { url: string }) => void) => ((mockUrl.on = on), { remove: () => (mockUrl.on = undefined) }),
}));
jest.mock('@/features/library/shared', () => ({ listenForShares: () => mockStop }));
jest.mock('@/sources/share', () => ({ iosShareUrl: (url: string) => mockShareUrl(url) }));

it('iPhone: the share that started the app, and the same one again while it runs', () => {
  const stop = startShares();
  mockUrl.on!({ url: 'tvbeam://dataUrl=key' });
  expect(mockShareUrl.mock.calls).toEqual([['tvbeam://dataUrl=key'], ['tvbeam://dataUrl=key']]);
  stop();
  expect([mockStop.mock.calls.length, mockUrl.on]).toEqual([1, undefined]);
});

it('the address of a share is not a page', () => {
  expect(redirectSystemPath({ path: 'tvbeam://dataUrl=key', initial: true })).toBe('/');
  expect(redirectSystemPath({ path: 'tvbeam://dataUrl=key', initial: false })).toBeNull();
  expect(redirectSystemPath({ path: '/player', initial: false })).toBe('/player');
});
