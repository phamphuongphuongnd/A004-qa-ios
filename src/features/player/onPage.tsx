/**
 * Sheets of the player follow the theme of the app, as in the mockup (S-14, S-17): light over the dark picture when the app is
 * light. `<PageTheme>` goes around `<Stage>`, `<OnPage>` around each sheet inside it.
 */
import { createContext, use, type ReactNode } from 'react';

import { AppearanceProvider, useDark } from '@/ui/appearance';

const PageDark = createContext<boolean | null>(null);

export const PageTheme = ({ children }: { children: ReactNode }) => <PageDark value={useDark()}>{children}</PageDark>;

export function OnPage({ children }: { children: ReactNode }) {
  const inside = useDark();
  return <AppearanceProvider preference={(use(PageDark) ?? inside) ? 'dark' : 'light'}>{children}</AppearanceProvider>;
}
