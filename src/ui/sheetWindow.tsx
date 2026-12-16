/**
 * The window of a sheet, without a look (pattern: A009 `src/ui/Overlays.tsx`): slides up, closes by ✕, a drag, a tap outside
 * or Back; asks first when there are unsaved changes; never under the status bar; the keyboard pushes it up.
 */
import { createContext, use, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Modal, Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { DiscardQuestion } from './discard';
import { sheetRoom, useKeyboardOverlap } from './keyboard';
import { IS_IOS } from './platform';

type CloseSheet = (then?: () => void) => void;
export interface SheetState extends DiscardQuestion {
  /** The handle, with the drag on it: first thing in the sheet. */
  handle: ReactNode;
  /** For the ✕: asks first when there are unsaved changes. */
  close: () => void;
  /** Keyboard up, little room: the buttons scroll along with the fields. */
  compact: boolean;
  /** Bottom padding of the sheet: safe area, or the keyboard. */
  paddingBottom: number;
}
interface SheetContextValue extends SheetState {
  leave: CloseSheet;
}
const SheetContext = createContext<SheetContextValue | null>(null);

/** For the parts of the design that draw the sheet and its question. */
export function useSheet(): SheetState {
  const s = use(SheetContext);
  if (!s) throw new Error('useSheet needs a SheetWindow around it');
  return s;
}
/**
 * Closes the sheet around this component with its animation, then runs `then`. Use it for everything that opens another
 * sheet or dialog: iPhone refuses a new window while the old one is still leaving. Outside a sheet `then` runs at once.
 */
export function useCloseSheet(): CloseSheet {
  return use(SheetContext)?.leave ?? ((then) => then?.());
}

export interface SheetWindowProps {
  visible: boolean;
  /** The sheet is gone: set `visible` to false here. */
  onClose: () => void;
  /** Unsaved changes: closing asks first. */
  dirty?: boolean;
  /** Colour behind the sheet. */
  dimStyle?: StyleProp<ViewStyle>;
  /** Greatest width on a tablet. */
  style?: StyleProp<ViewStyle>;
  /** The part to drag: the little handle and the title. Needs a way to close for the screen reader. */
  handle: ReactNode;
  /** Over everything: the toast. */
  over?: ReactNode;
  /** Drawn over the window while "Discard changes?" is asked; its buttons call `keep` and `discard` of `useSheet()`. */
  question: ReactNode;
  /**
   * The sheet, one component with `flexShrink: 1` that reads `useSheet()`: `handle`, the title with a ✕ (`close`), the
   * scrolling part (`KeyboardScrollView`), the buttons.
   */
  children: ReactNode;
}

/** Draws nothing until it is opened the first time, so a screen can keep several at no cost (A009 B-20). */
export function SheetWindow(props: SheetWindowProps) {
  const [opened, setOpened] = useState(props.visible);
  if (props.visible && !opened) setOpened(true);
  return opened ? <OpenWindow {...props} /> : null;
}

const settle = (drag: Animated.Value) => Animated.spring(drag, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: 18 }).start();

function OpenWindow({ visible, onClose, dirty, dimStyle, style, handle, over, question, children }: SheetWindowProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [drag] = useState(() => new Animated.Value(height));
  const [asking, setAsking] = useState(false);
  const root = useRef<ComponentRef<typeof View>>(null);
  const after = useRef<(() => void) | null>(null);
  const keyboard = useKeyboardOverlap(root);
  const room = sheetRoom(height, keyboard.overlap, insets);

  // At the bottom edge again after every close, so opening only has to slide it up; turning the phone moves nothing.
  useEffect(() => {
    if (visible) settle(drag);
  }, [visible, drag]);

  const runAfter = () => {
    const then = after.current;
    after.current = null;
    then?.();
  };
  const leave: CloseSheet = (then) => {
    after.current = then ?? null;
    Animated.timing(drag, { toValue: height, duration: 180, useNativeDriver: true }).start(() => {
      onClose();
      // iPhone says when the window is really gone (onDismiss); the timer is for the case that it never does.
      if (IS_IOS) setTimeout(runAfter, 600);
      else runAfter();
    });
  };
  const ask = () => {
    if (!dirty) return leave();
    settle(drag);
    setAsking(true);
  };
  const pan = usePanGesture({
    runOnJS: true,
    onUpdate: (e) => drag.setValue(Math.max(0, e.translationY)),
    onDeactivate: (e) => {
      if (e.translationY > 120 || e.velocityY > 900) ask();
      else settle(drag);
    },
  });

  const state: SheetContextValue = {
    handle: (
      <GestureDetector gesture={pan}>
        <View>{handle}</View>
      </GestureDetector>
    ),
    close: ask,
    compact: room.compact,
    paddingBottom: room.paddingBottom,
    asking,
    keep: () => setAsking(false),
    discard: () => {
      setAsking(false);
      leave();
    },
    leave,
  };
  return (
    <Modal visible={visible} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={ask} onDismiss={runAfter}>
      <SheetContext value={state}>
        <GestureHandlerRootView style={styles.fill}>
          <View ref={root} onLayout={keyboard.onLayout} style={[styles.bottom, { paddingBottom: room.keyboardSpace }]}>
            <Animated.View style={[StyleSheet.absoluteFill, dimStyle, { opacity: drag.interpolate({ inputRange: [0, height], outputRange: [1, 0], extrapolate: 'clamp' }) }]}>
              <Pressable testID="sheet-dim" style={StyleSheet.absoluteFill} onPress={ask} accessible={false} importantForAccessibility="no" />
            </Animated.View>
            <Animated.View style={[styles.width, style, { maxHeight: room.maxHeight, transform: [{ translateY: drag }] }]}>
              {children}
            </Animated.View>
            {over}
            {asking ? <View style={StyleSheet.absoluteFill}>{question}</View> : null}
          </View>
        </GestureHandlerRootView>
      </SheetContext>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bottom: { flex: 1, justifyContent: 'flex-end' },
  width: { width: '100%', alignSelf: 'center' },
});
