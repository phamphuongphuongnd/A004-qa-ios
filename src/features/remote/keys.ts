/**
 * The buttons and the touchpad of S-23, without a look: what goes on the Pressable, on the View.
 * The TV hears a button when the finger comes DOWN; a screen reader and a hardware keyboard only "click" it.
 */
import { AndroidHaptics, ImpactFeedbackStyle, impactAsync, performAndroidHapticsAsync } from 'expo-haptics';
import { useEffect, useRef } from 'react';
import type { AccessibilityActionEvent, GestureResponderEvent, PressableProps, ViewProps } from 'react-native';

import { db, getSetting } from '@/db';
import { t } from '@/i18n';
import { remotes, touchpad, TOUCHPAD_IDLE, type Finger, type RemoteKey } from '@/remotes';
import { IS_ANDROID } from '@/ui/platform';
import { showToast } from '@/ui/toasts';

/** A light tick, unless "Vibrate on tap" is off (S-26) or the phone itself has touch feedback off. */
export function buzz(): void {
  if (!getSetting(db, 'vibrateOnTap')) return;
  void (IS_ANDROID ? performAndroidHapticsAsync(AndroidHaptics.Virtual_Key) : impactAsync(ImpactFeedbackStyle.Light)).catch(() => undefined);
}

let powerNoteShown = false;
/** Jest only. */
export const forgetPowerNote = () => void (powerNoteShown = false);

/** false = the TV is not there yet: a dimmed button says why instead of doing nothing. */
function ready(key: RemoteKey): boolean {
  const { status } = remotes().getSnapshot();
  if (status !== 'connected') {
    showToast(t('remote:s23.connecting'));
    return false;
  }
  buzz();
  if (key === 'power' && !powerNoteShown) {
    powerNoteShown = true;
    showToast(t('remote:s23.powerNote'));
  }
  return true;
}

const tapOnce = (key: RemoteKey) => {
  if (ready(key)) void remotes().press(key);
};
const down = (key: RemoteKey) => {
  if (ready(key)) remotes().holdStart(key);
};
/** Only its own key: a second finger may hold another one by now. */
const up = (key: RemoteKey) => {
  if (remotes().heldKey === key) remotes().holdEnd();
};

/** Spoken name of a key. The digits say themselves. */
export const keyName = (key: RemoteKey): string => (/^num/.test(key) ? key.slice(3) : t(`remote:s23.keys.${key as Exclude<RemoteKey, `num${number}`>}`));

/** Spread on a Pressable. Arrows and volume repeat while held. */
export function useRemoteKey(key: RemoteKey): Pick<PressableProps, 'accessibilityRole' | 'accessibilityLabel' | 'onPressIn' | 'onPressOut' | 'onPress'> {
  // The button may go while it is held: the TV drops out, the layout changes.
  useEffect(() => () => up(key), [key]);
  return {
    accessibilityRole: 'button',
    accessibilityLabel: keyName(key),
    onPressIn: () => down(key),
    onPressOut: () => up(key),
    // A finger was served by onPressIn. Its onPress comes before OR after onPressOut (Pressability), so ask the event.
    onPress: (e: GestureResponderEvent) => {
      if (!e.nativeEvent.changedTouches) tapOnce(key);
    },
  };
}

const ARROWS = ['up', 'down', 'left', 'right'] as const;

/** Spread on the View of the touchpad. It keeps the finger for itself: the page around it does not scroll. */
export function useTouchpad(): ViewProps {
  const state = useRef(TOUCHPAD_IDLE);
  /** The finger that is followed; others do nothing. */
  const finger = useRef<string | null>(null);

  const feed = (f: Finger) => {
    const next = touchpad(state.current, f);
    state.current = next.state;
    for (const a of next.actions) {
      if (a.type === 'press') tapOnce(a.key);
      else if (a.type === 'hold') down(a.key);
      else remotes().holdEnd();
    }
  };
  const lift = (e: GestureResponderEvent) => {
    const { identifier, pageX, pageY } = e.nativeEvent;
    if (finger.current !== String(identifier)) return;
    finger.current = null;
    feed({ type: 'up', x: pageX, y: pageY, at: Date.now() });
  };
  const cancel = () => {
    finger.current = null;
    feed({ type: 'cancel' });
  };
  useEffect(
    () => () => {
      if (state.current.key) remotes().holdEnd();
    },
    [],
  );

  return {
    accessible: true,
    accessibilityRole: 'button',
    accessibilityLabel: t('remote:s23.touchpad.label'),
    accessibilityActions: [{ name: 'activate' }, ...ARROWS.map((name) => ({ name, label: keyName(name) }))],
    onAccessibilityAction: (e: AccessibilityActionEvent) => {
      const name = e.nativeEvent.actionName;
      if (name === 'activate') tapOnce('ok');
      else if ((ARROWS as readonly string[]).includes(name)) tapOnce(name as RemoteKey);
    },
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderTerminationRequest: () => false,
    onResponderGrant: (e: GestureResponderEvent) => {
      const { identifier, pageX, pageY } = e.nativeEvent;
      finger.current = String(identifier);
      feed({ type: 'down', x: pageX, y: pageY, at: Date.now() });
      // true = Android's own scroll view lets go too.
      return true;
    },
    onResponderMove: (e: GestureResponderEvent) => {
      const at = e.nativeEvent.touches.find((x) => String(x.identifier) === finger.current);
      if (at) feed({ type: 'move', x: at.pageX, y: at.pageY, at: Date.now() });
    },
    onResponderEnd: lift,
    onResponderRelease: lift,
    onResponderTerminate: cancel,
  } as ViewProps;
}
