import { Tabs } from 'expo-router';

import { useLayoutInfo } from '@/ui/layout';
import { TABS } from '@/ui/navigation';
import { TabBar } from '@/ui/TabBar';
import { useColors } from '@/ui/theme';

/** product.md §4: four tabs, at the left on a tablet. The mini-player is drawn by `<Screen tab>`. */
export default function TabsLayout() {
  const c = useColors();
  const { wide } = useLayoutInfo();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarPosition: wide ? 'left' : 'bottom', sceneStyle: { backgroundColor: c.bg } }} tabBar={(props) => <TabBar {...props} />}>
      {TABS.map(({ route, label }) => (
        <Tabs.Screen key={route} name={route} options={{ title: label() }} />
      ))}
    </Tabs>
  );
}
