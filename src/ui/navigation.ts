/** Tabs and Back, without a look. */
import { useNavigation, type Tabs } from 'expo-router';
import { useLayoutEffect, type ComponentProps } from 'react';
import type { ViewStyle } from 'react-native';

import { t } from '@/i18n';
import { router } from '@/services/router';

/** product.md §4: the four tabs, in order. Route names are the files of app/(tabs). */
export const TABS = [
  { route: 'index', label: () => t('tabs.library') },
  { route: 'saved', label: () => t('tabs.saved') },
  { route: 'remote', label: () => t('tabs.remote') },
  { route: 'settings', label: () => t('tabs.settings') },
] as const;
export type TabRoute = (typeof TABS)[number]['route'];

export type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/** For a tab bar of our own, `<Tabs tabBar={(p) => …}>`: which tab is lit, what a tap does, whether it is hidden now. */
export function tabBarState({ state, descriptors, emitter, navigateToTab }: TabBarProps) {
  const front = state.routes[state.index];
  return {
    active: (front?.name ?? 'index') as TabRoute,
    hidden: !!front && (descriptors[front.key]?.options.tabBarStyle as ViewStyle | undefined)?.display === 'none',
    go: (name: TabRoute) => {
      const route = state.routes.find((r) => r.name === name);
      if (!route) return;
      const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
      if (front?.key !== route.key && !event.defaultPrevented) navigateToTab(route.key);
    },
  };
}

/** In a tab, while several items are being chosen (product.md §4.2): tabs and mini-player make room for the actions. */
export function useHideTabBar(hidden: boolean): void {
  const navigation = useNavigation();
  useLayoutEffect(() => navigation.setOptions({ tabBarStyle: hidden ? HIDDEN : undefined }), [navigation, hidden]);
}
const HIDDEN = { display: 'none' } as const;

/** From a page pushed above the tabs that shows the tab bar too ("trang con, còn tab"). */
export const goToTab = (to: TabRoute) => router.dismissTo(to === 'index' ? '/' : `/${to}`);

/** Back, or the Library when the page was opened by a link and has nothing under it. */
export const goBack = () => (router.canGoBack() ? router.back() : router.dismissTo('/'));
