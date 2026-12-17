/**
 * Questions and short messages in the middle of the screen (pattern: A009 `src/ui/Overlays.tsx`, B-106). The card is never
 * taller than the window: title, text and fields scroll, the buttons under them are always on screen.
 */
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '@/i18n';

import { Button } from './Button';
import { DIALOG_MARGIN, DIALOG_PAD, DIALOG_WIDTH, dialogButtonsStacked, dialogMaxHeight } from './dialogLayout';
import { discardTexts, type DiscardQuestion } from './discard';
import { TextField } from './Fields';
import { IS_IOS } from './platform';
import { useColors } from './theme';
import { RADIUS } from './tokens';
import { Txt } from './Txt';

export interface DialogProps {
  title: string;
  body?: string;
  /** Right. */
  confirmLabel: string;
  onConfirm: () => void;
  /** Left, the safe one. `null` = a message with one button. Default "Cancel". */
  cancelLabel?: string | null;
  /** Also: tap outside, Back. */
  onCancel: () => void;
  /** Deletes or stops something: red. */
  danger?: boolean;
  /** Confirm is running: spinner, nothing closes it. */
  busy?: boolean;
  /** A field or a list between the text and the buttons. */
  children?: ReactNode;
}

/** The card alone: qa gallery, and a question inside a sheet. In screens: `<Dialog>`. */
export function DialogCard({ title, body, confirmLabel, onConfirm, cancelLabel = t('actions.cancel'), onCancel, danger, busy, children }: DialogProps) {
  const c = useColors();
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <View accessibilityViewIsModal testID="dialog-card" style={[styles.card, { maxHeight: dialogMaxHeight(height, insets), backgroundColor: c.surface }]}>
      <ScrollView testID="dialog-scroll" style={styles.scroll} contentContainerStyle={styles.inside} bounces={false} keyboardShouldPersistTaps="handled">
        <Txt kind="titleLg" style={styles.title}>
          {title}
        </Txt>
        {body ? <Txt color="ink2">{body}</Txt> : null}
        {children}
      </ScrollView>
      <View testID="dialog-buttons" style={dialogButtonsStacked(fontScale, width) ? styles.stack : styles.row}>
        {cancelLabel === null ? null : <Button kind="text" label={cancelLabel} onPress={onCancel} disabled={busy} />}
        <Button kind={danger ? 'danger' : 'text'} label={confirmLabel} onPress={onConfirm} busy={busy} />
      </View>
    </View>
  );
}

/** Dims what is under it and keeps the card above the keyboard. */
export function DialogLayer({ onCancel, children }: { onCancel?: () => void; children: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior={IS_IOS ? 'padding' : 'height'} style={[styles.layer, { paddingTop: insets.top + DIALOG_MARGIN, paddingBottom: insets.bottom + DIALOG_MARGIN }]}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]} onPress={onCancel} accessible={false} importantForAccessibility="no" />
      {children}
    </KeyboardAvoidingView>
  );
}

function Window({ visible, onCancel, children }: { visible: boolean; onCancel?: () => void; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onCancel}>
      <DialogLayer onCancel={onCancel}>{children}</DialogLayer>
    </Modal>
  );
}

/** `<Dialog visible={asking} title="Clear the queue?" body="…" confirmLabel="Clear" danger onConfirm={…} onCancel={…} />` */
export function Dialog({ visible, ...card }: DialogProps & { visible: boolean }) {
  return (
    <Window visible={visible} onCancel={card.busy ? undefined : card.onCancel}>
      <DialogCard {...card} />
    </Window>
  );
}

/** Longest name of a playlist or a TV. */
export const NAME_MAX = 60;

export interface NameDialogProps {
  visible: boolean;
  /** "New playlist", "Rename this TV". */
  title: string;
  confirmLabel: string;
  initial?: string;
  /** The words under the field when the name will not do, or null. */
  check: (name: string) => string | null;
  /** Longest name; the field stops there. Default `NAME_MAX`, so a name that is too long never has to be reported. */
  maxLength?: number;
  /** Grey words in the empty field. */
  placeholder?: string;
  /** The name without spaces around it. */
  onConfirm: (name: string) => void;
  onCancel: () => void;
}
/** One field "Name", the error right under it (product.md §5.0). Starts from `initial` every time it opens. */
export function NameDialog({ visible, ...rest }: NameDialogProps) {
  return (
    <Window visible={visible} onCancel={rest.onCancel}>
      <NameCard {...rest} />
    </Window>
  );
}
/** "New playlist", "Save as playlist": a NameDialog with the hint "Movie night" (product.md §5.0). The check is yours. */
export function PlaylistNameDialog(props: NameDialogProps) {
  return <NameDialog placeholder={t('saved:name.hint')} {...props} />;
}
export function NameCard({ title, confirmLabel, initial = '', check, maxLength = NAME_MAX, placeholder, onConfirm, onCancel, focus = true }: Omit<NameDialogProps, 'visible'> & { focus?: boolean }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const done = () => {
    const clean = name.trim();
    const wrong = check(clean);
    if (wrong) setError(wrong);
    else onConfirm(clean);
  };
  return (
    <DialogCard title={title} confirmLabel={confirmLabel} onConfirm={done} onCancel={onCancel}>
      <TextField
        label={t('renameTv.label')}
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        error={error}
        autoFocus={focus}
        maxLength={maxLength}
        placeholder={placeholder}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={done}
        style={styles.name}
      />
    </DialogCard>
  );
}

/** "Discard changes?" of a form: `<DiscardDialog {...useDiscardGuard(dirty, saved)} />`. Sheets have their own. */
export function DiscardDialog({ asking, keep, discard }: DiscardQuestion) {
  return <Dialog visible={asking} danger {...discardTexts()} onCancel={keep} onConfirm={discard} />;
}

const styles = StyleSheet.create({
  layer: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: DIALOG_PAD },
  card: { width: '100%', maxWidth: DIALOG_WIDTH, flexShrink: 1, minHeight: 0, borderRadius: RADIUS.sheet, paddingTop: DIALOG_PAD, paddingBottom: 12 },
  title: { fontSize: 20, lineHeight: 26 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  inside: { gap: 8, paddingHorizontal: DIALOG_PAD },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: 4, marginTop: 12, paddingHorizontal: 12 },
  stack: { gap: 4, marginTop: 12, paddingHorizontal: 18 },
  name: { marginTop: 8 },
});
