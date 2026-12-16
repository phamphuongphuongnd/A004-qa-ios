import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColors } from './theme';
import { useToast } from './toasts';
import { CONTENT_MAX, HIT, RADIUS, SHADOW } from './tokens';
import { Label, Txt } from './Txt';

/** From plain values (qa gallery). In the app: `showToast(…)`. */
export function ToastView({ message, action, onAction }: { message: string; action?: string; onAction?: () => void }) {
  const c = useColors();
  return (
    <View accessibilityLiveRegion="polite" style={[styles.toast, { backgroundColor: c.player, boxShadow: SHADOW.float }]}>
      <Txt kind="label" color="onPlayer" style={styles.text}>
        {message}
      </Txt>
      {action ? (
        <Pressable accessibilityRole="button" accessibilityLabel={action} onPress={onAction} style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}>
          <Label weight={700} color="accentOnDark">
            {action}
          </Label>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Where the toast is drawn: once at the root, after the screens. A sheet is a window over the app and draws its own, at the `top`. */
export function ToastHost({ top }: { top?: boolean }) {
  const { toast, floor, act } = useToast();
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.host, top && styles.top]}>
      <View style={[styles.width, top ? { marginTop: insets.top + 12 } : { marginBottom: (floor || insets.bottom) + 12 }]}>
        <ToastView message={toast.message} action={toast.action?.label} onAction={act} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 16 },
  top: { justifyContent: 'flex-start' },
  width: { width: '100%', maxWidth: CONTENT_MAX },
  toast: { flexDirection: 'row', alignItems: 'center', minHeight: HIT, borderRadius: RADIUS.field, paddingLeft: 16, paddingRight: 8 },
  text: { flex: 1, paddingVertical: 12 },
  action: { minHeight: HIT, minWidth: HIT, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
});
