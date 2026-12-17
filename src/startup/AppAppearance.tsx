import type { ReactNode } from 'react';

import { db, getSetting, useLive } from '@/db';
import { AppearanceProvider, SystemBars } from '@/ui/appearance';
import { useColors } from '@/ui/theme';

/** S-26 "Theme", from the database: `setSettings(db, { theme: 'dark' })` changes the whole app at once. */
export function AppAppearance({ children }: { children: ReactNode }) {
  const preference = useLive(() => getSetting(db, 'theme'), [], ['settings']);
  return (
    <AppearanceProvider preference={preference}>
      <Bars />
      {children}
    </AppearanceProvider>
  );
}

function Bars() {
  return <SystemBars background={useColors().bg} />;
}
