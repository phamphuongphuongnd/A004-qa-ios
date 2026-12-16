/** Sheets with the look of the app. The window, the drag and the keyboard are in sheetWindow.tsx. */
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';

import { IconButton } from './Button';
import { DialogCard, DialogLayer } from './Dialog';
import { discardTexts } from './discard';
import { KeyboardScrollView } from './keyboardAvoid';
import { Thumb } from './Media';
import { OptionRow, type OptionRowProps } from './Rows';
import { SheetWindow, useCloseSheet, useSheet } from './sheetWindow';
import { useColors } from './theme';
import { ToastHost } from './Toast';
import { CONTENT_MAX, RADIUS } from './tokens';
import { Txt } from './Txt';

interface HeadProps {
  title?: string;
  /** In place of the title: `<SheetItem>`. */
  head?: ReactNode;
  /** Beside the title: an icon button. */
  right?: ReactNode;
  /** Draw a ✕ too (S-10). Every sheet closes by a drag, a tap outside, Back, and for a screen reader by its handle. */
  close?: boolean;
}

export interface SheetProps extends HeadProps {
  visible: boolean;
  /** The sheet is gone: set `visible` to false here. */
  onClose: () => void;
  /** Unsaved changes: closing asks first. */
  dirty?: boolean;
  /** Stays at the bottom while the rest scrolls: `<Button full>` under each other. */
  footer?: ReactNode;
  /** false: the content is a list that scrolls by itself. */
  scroll?: boolean;
  children?: ReactNode;
}

/** `<Sheet visible={open} onClose={() => setOpen(false)} title="Sleep timer">…</Sheet>` */
export function Sheet({ visible, onClose, dirty, footer, scroll, children, ...head }: SheetProps) {
  const c = useColors();
  return (
    <SheetWindow visible={visible} onClose={onClose} dirty={dirty} dimStyle={{ backgroundColor: c.scrim }} style={styles.width} handle={<WindowHead {...head} />} over={<ToastHost top />} question={<Discard />}>
      <Inside footer={footer} scroll={scroll}>
        {children}
      </Inside>
    </SheetWindow>
  );
}

function WindowHead(head: HeadProps) {
  return <SheetHead {...head} onClose={useSheet().close} />;
}

function Inside({ footer, scroll = true, children }: Pick<SheetProps, 'footer' | 'scroll' | 'children'>) {
  const c = useColors();
  const { handle, compact, paddingBottom } = useSheet();
  const buttons = footer ? <View style={styles.footer}>{footer}</View> : null;
  return (
    <View testID="sheet" style={[styles.surface, { backgroundColor: c.surface, paddingBottom }]}>
      {handle}
      {scroll ? (
        <KeyboardScrollView style={styles.scroll} bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.end}>
          {children}
          {compact ? buttons : null}
        </KeyboardScrollView>
      ) : (
        <View style={styles.list}>{children}</View>
      )}
      {scroll && compact ? null : buttons}
    </View>
  );
}

function Discard() {
  const { keep, discard } = useSheet();
  return (
    <DialogLayer onCancel={keep}>
      <DialogCard danger {...discardTexts()} onCancel={keep} onConfirm={discard} />
    </DialogLayer>
  );
}

/** The little bar, then title or item, then the buttons. All of it can be dragged. */
function SheetHead({ title, head, right, close, onClose }: HeadProps & { onClose: () => void }) {
  const c = useColors();
  return (
    <View>
      {/* Not a button for the finger, which drags here; the screen reader closes the sheet with it. */}
      <View testID="sheet-handle" accessible accessibilityRole="button" accessibilityLabel={t('actions.close')} accessibilityActions={[{ name: 'activate' }]} onAccessibilityAction={onClose} onAccessibilityTap={onClose} style={styles.grabArea}>
        <View style={[styles.grab, { backgroundColor: c.grab }]} />
      </View>
      {title || head || right || close ? (
        <View style={styles.head}>
          <View style={styles.grow}>{head ?? <Txt kind="titleLg">{title}</Txt>}</View>
          {right}
          {close ? <IconButton icon="close" color="ink2" label={t('actions.close')} onPress={onClose} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Head of a sheet about one item: picture, name, "Video, 2:15 · 412 MB" (menu "⋯", S-18, S-29). `wide` = a film. */
export function SheetItem({ item, sub, progress, wide }: { item: MediaItem; sub?: string; progress?: number; wide?: boolean }) {
  return (
    <View style={styles.item}>
      <Thumb item={item} size={wide ? 60 : 56} width={wide ? 96 : 56} progress={progress} />
      <View style={styles.grow}>
        <Txt weight={600} lines={2} heading>
          {item.name}
        </Txt>
        {sub ? (
          <Txt kind="caption" color="ink2">
            {sub}
          </Txt>
        ) : null}
      </View>
    </View>
  );
}

type ListSheetProps = Omit<SheetProps, 'children' | 'footer' | 'dirty' | 'scroll'>;
export type MenuItem = Omit<OptionRowProps, 'selected' | 'mark'>;
type MenuItems = readonly (MenuItem | false | null | undefined)[];

/**
 * The "⋯" menu. Closes, then runs the action, which may open the next sheet. `false` items are left out.
 * `<MenuSheet visible onClose head={<SheetItem item={item} />} items={[{ icon: 'tv', label: t('menu.cast'), onPress }]} />`
 */
export function MenuSheet({ items, ...sheet }: ListSheetProps & { items: MenuItems }) {
  return (
    <Sheet {...sheet}>
      <MenuRows items={items} />
    </Sheet>
  );
}
function MenuRows({ items }: { items: MenuItems }) {
  const close = useCloseSheet();
  return items.map((it) => it && <OptionRow {...it} key={it.label} onPress={() => close(it.onPress)} />);
}

interface ChoiceProps<T extends string | number> {
  options: readonly { value: T; label: string; sub?: string }[];
  value: T;
  onChange: (v: T) => void;
}
/** Choose one, and it closes: "Newest · Oldest · Name · Largest", "Photo quality", "Theme". */
export function ChoiceSheet<T extends string | number>({ options, value, onChange, ...sheet }: ListSheetProps & ChoiceProps<T>) {
  return (
    <Sheet {...sheet}>
      <Choices options={options} value={value} onChange={onChange} />
    </Sheet>
  );
}
function Choices<T extends string | number>({ options, value, onChange }: ChoiceProps<T>) {
  const close = useCloseSheet();
  return (
    <View accessibilityRole="radiogroup">
      {options.map((o) => (
        <OptionRow key={o.value} label={o.label} sub={o.sub} selected={o.value === value} onPress={() => close(() => onChange(o.value))} />
      ))}
    </View>
  );
}

/** The look of a sheet that is a route (S-05, S-15), inside `<SheetFrame {...useSheetFrameLook()} onBackdropPress={…}>`. */
export function RouteSheet({ onClose, footer, children, ...head }: HeadProps & Pick<SheetProps, 'onClose' | 'footer' | 'children'>) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={[styles.surface, { backgroundColor: c.surface, paddingBottom: bottom + 8 }]}>
      <SheetHead {...head} onClose={onClose} />
      <ScrollView style={styles.scroll} bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.end}>
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}
export function useSheetFrameLook(): { dimStyle: StyleProp<ViewStyle>; style: StyleProp<ViewStyle> } {
  return { dimStyle: { backgroundColor: useColors().scrim }, style: styles.width };
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  width: { maxWidth: CONTENT_MAX },
  surface: { flexShrink: 1, borderTopLeftRadius: RADIUS.sheet, borderTopRightRadius: RADIUS.sheet, overflow: 'hidden' },
  grabArea: { height: 24, alignItems: 'center', paddingTop: 8 },
  grab: { width: 36, height: 4, borderRadius: 2 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingLeft: 24, paddingRight: 8, paddingBottom: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, paddingRight: 16 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { flexShrink: 1, minHeight: 0 },
  end: { paddingBottom: 8 },
  footer: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
});
