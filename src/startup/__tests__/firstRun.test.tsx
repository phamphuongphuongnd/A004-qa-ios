import { draw } from '@/ui/testing';

import { needsOnboarding, useFirstRun } from '../firstRun';

let mockPath = '/';
let mockOnboarded = false;
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ usePathname: () => mockPath, useRootNavigationState: () => ({ key: 'root' }) }));
jest.mock('@/services/router', () => ({ router: { replace: (to: string) => mockReplace(to) } }));
jest.mock('@/db', () => ({ db: {}, getSetting: () => mockOnboarded }));

function Root() {
  useFirstRun();
  return null;
}

it('S-01 only on the first start, and only when the library is where the app opens', () => {
  expect([needsOnboarding(false, '/'), needsOnboarding(true, '/'), needsOnboarding(false, '/share'), needsOnboarding(false, '/player')]).toEqual([true, false, false, false]);
});

it('asks once: coming back to the library later does not open it again', async () => {
  const d = await draw(<Root />);
  expect(mockReplace.mock.calls).toEqual([['/onboarding']]);
  mockPath = '/onboarding';
  await d.update(<Root />);
  mockPath = '/';
  await d.update(<Root />);
  expect(mockReplace).toHaveBeenCalledTimes(1);
  await d.unmount();
});

it('not again after it was finished', async () => {
  mockReplace.mockClear();
  mockOnboarded = true;
  const d = await draw(<Root />);
  expect(mockReplace).not.toHaveBeenCalled();
  await d.unmount();
});
