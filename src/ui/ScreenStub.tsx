import { ScrollView, Text } from 'react-native';

import { useColors } from './theme';

/**
 * Placeholder until the screen's lane replaces it (Step 3): shows which screen of product.md §5 belongs here.
 * scripts/check-release-bundle.mjs fails a release that still has one.
 */
export function ScreenStub({ id, name }: { id: string; name: string }) {
  const { ink } = useColors();
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Text testID={`stub-${id}`} style={{ fontSize: 18, color: ink }}>{`${id} · ${name}`}</Text>
    </ScrollView>
  );
}
