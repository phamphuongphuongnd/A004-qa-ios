/** What the three lists of S-20 share: title, chips, the empty page, and the width of the list itself. */
import { createContext, useContext, useState, type ReactElement, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';

import { t } from '@/i18n';
import { Chips, Empty, Screen, TabHeader, useBottomSpace, useLayoutInfo, type IconName } from '@/ui';

export const VIEWS = ['playlists', 'favorites', 'recent'] as const;
export type SavedView = (typeof VIEWS)[number];
export const SavedViewContext = createContext<{ view: SavedView; pick: (v: SavedView) => void }>({ view: 'playlists', pick: () => undefined });

interface FrameProps {
  /** `chips` are given when they scroll away with the list (big text, a phone on its side): put them on top of it. */
  children: (chips: ReactElement | null) => ReactNode;
  /** While choosing several: in place of the title and of the tabs. */
  head?: ReactElement;
  footer?: ReactElement;
  /** A list of rows, not a grid. */
  narrow?: boolean;
}
export function Frame({ children, head, footer, narrow }: FrameProps) {
  const { view, pick } = useContext(SavedViewContext);
  const { stacked, height } = useLayoutInfo();
  const scrolls = stacked || height < 480;
  const chips = <Chips value={view} onChange={pick} items={VIEWS.map((value) => ({ value, label: t(`saved:chips.${value}`) }))} />;
  return (
    <Screen
      tab
      narrow={narrow}
      testID="saved"
      footer={footer}
      header={
        <>
          {head ?? <TabHeader title={t('tabs.saved')} />}
          {scrolls ? null : chips}
        </>
      }
    >
      {children(scrolls ? chips : null)}
    </Screen>
  );
}

/** "No playlists yet" and the like. It scrolls: with big text it is taller than the room. */
export function Nothing({ icon, title, body, top, children }: { icon: IconName; title: string; body?: string; top?: ReactNode; children?: ReactNode }) {
  const bottom = useBottomSpace();
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: bottom }}>
      {top}
      <Empty icon={icon} title={title} body={body}>
        {children}
      </Empty>
    </ScrollView>
  );
}

/** A grid needs the width of the list: on a tablet the tabs stand beside it. */
export function Measured({ children }: { children: (width: number, fontScale: number) => ReactNode }) {
  const window = useWindowDimensions();
  const [own, setOwn] = useState<{ of: number; width: number } | null>(null);
  return (
    <View style={{ flex: 1 }} onLayout={(e) => setOwn({ of: window.width, width: e.nativeEvent.layout.width })}>
      {children(own?.of === window.width ? own.width : window.width, window.fontScale)}
    </View>
  );
}
