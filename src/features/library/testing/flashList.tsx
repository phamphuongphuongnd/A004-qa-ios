/**
 * FlashList for Jest (the real one is an ES module and measures native views): draws the header and the first rows, tells
 * which are on screen. `jest.mock('@shopify/flash-list', () => jest.requireActual('../testing/flashList'))`
 */
import type { FlashListProps } from '@shopify/flash-list';
import { useEffect, type ReactElement, type ReactNode } from 'react';
import { View } from 'react-native';

export const DRAWN = 30;
/** Props of the list drawn last. */
export const lastList: { props: FlashListProps<unknown> | null } = { props: null };

export function FlashList<T>(props: FlashListProps<T>) {
  const { data, renderItem, keyExtractor, onViewableItemsChanged, ListHeaderComponent, ListFooterComponent, ListEmptyComponent, testID } = props;
  const rows = (data ?? []).slice(0, DRAWN);
  const seen = rows.map((item, index) => keyExtractor?.(item, index)).join();
  useEffect(() => {
    lastList.props = props as FlashListProps<unknown>;
  });
  useEffect(() => {
    onViewableItemsChanged?.({ viewableItems: rows.map((item, index) => ({ item, index, isViewable: true, key: String(index), timestamp: 0 })), changed: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- like the real one: when other rows are on screen
  }, [seen]);
  return (
    <View testID={testID}>
      {ListHeaderComponent as ReactNode}
      {rows.length ? null : (ListEmptyComponent as ReactNode)}
      {rows.map((item, index) => (
        <View key={keyExtractor?.(item, index) ?? index}>{renderItem?.({ item, index, target: 'Cell', extraData: props.extraData }) as ReactElement | null}</View>
      ))}
      {ListFooterComponent as ReactNode}
    </View>
  );
}
