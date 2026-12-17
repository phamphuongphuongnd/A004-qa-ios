import { useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { InputAccessoryView, Keyboard, StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { t } from '@/i18n';

import { Button, IconButton } from './Button';
import { needsDoneBar, useFieldFocus } from './form';
import { Icon } from './Icon';
import { useLayoutInfo } from './layout';
import { family, useColors } from './theme';
import { RADIUS } from './tokens';
import { Txt } from './Txt';

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'editable' | 'secureTextEntry'> {
  label: string;
  /** Under the field, while there is no error. */
  help?: string;
  /** What to do, in one sentence: "Enter the server address." From `form.field('host')`. */
  error?: string | null;
  disabled?: boolean;
  /** Password: hidden, with the eye to show it. */
  secure?: boolean;
  /** Inside the box, at its end. */
  right?: ReactNode;
  ref?: Ref<ComponentRef<typeof TextInput>>;
  style?: StyleProp<ViewStyle>;
}

const DONE_BAR = 'tvbeam-done';

/** `<TextField label="Server address" placeholder="192.168.1.20" value={host} onChangeText={…} {...form.field('host')} />` */
export function TextField({ label, help, error, disabled, secure, right, ref, style, onFocus, onBlur, ...input }: TextFieldProps) {
  const c = useColors();
  const { block, focused, input: focusing } = useFieldFocus({ onFocus, onBlur });
  const [shown, setShown] = useState(false);
  const bar = needsDoneBar(input.keyboardType);
  return (
    // collapsable: Android must keep this view, it is measured to scroll the whole block into sight.
    <View ref={block} collapsable={false} style={style}>
      <Txt kind="caption" weight={600} color="ink2" style={styles.label} accessible={false} importantForAccessibility="no">
        {label}
      </Txt>
      <View style={[styles.box, { backgroundColor: c.surface, borderColor: error ? c.error : focused ? c.accent : c.line, opacity: disabled ? 0.5 : 1 }, focused && !error && { boxShadow: `0 0 0 3px ${c.accentSoft}` }]}>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ?? help}
          placeholderTextColor={c.ink3}
          selectionColor={c.accent}
          cursorColor={c.accent}
          autoCapitalize={secure ? 'none' : undefined}
          autoCorrect={secure ? false : undefined}
          {...input}
          {...focusing}
          editable={!disabled}
          secureTextEntry={secure && !shown}
          inputAccessoryViewID={bar ? DONE_BAR : input.inputAccessoryViewID}
          style={[styles.input, { color: c.ink, fontFamily: family(500) }]}
        />
        {secure ? <IconButton icon={shown ? 'eyeOff' : 'eye'} size={20} color="ink2" label={t(shown ? 'a11y.hidePassword' : 'a11y.showPassword')} onPress={() => setShown(!shown)} style={styles.end} /> : null}
        {right}
      </View>
      {bar && focused ? (
        <InputAccessoryView nativeID={DONE_BAR}>
          <View style={[styles.done, { backgroundColor: c.surface2 }]}>
            <Button kind="text" size="sm" label={t('actions.done')} onPress={() => Keyboard.dismiss()} />
          </View>
        </InputAccessoryView>
      ) : null}
      {error ? <FieldError text={error} /> : null}
      {help && !error ? (
        <Txt kind="caption" color="ink2" style={styles.under} accessible={false} importantForAccessibility="no">
          {help}
        </Txt>
      ) : null}
    </View>
  );
}

/** The red line under a field; alone, under a group. Said when it appears. */
export function FieldError({ text }: { text: string }) {
  return (
    <View style={[styles.error, styles.under]} accessibilityLiveRegion="polite">
      <View style={styles.errorIcon}>
        <Icon name="warn" size={15} color="error" width={2} />
      </View>
      <Txt kind="caption" weight={600} color="error" style={styles.shrink}>
        {text}
      </Txt>
    </View>
  );
}

interface SearchFieldProps extends Omit<TextInputProps, 'style' | 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  /** The grey text and the spoken name. */
  label: string;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}
/** S-06, in place of a title. The ✕ empties it. */
export function SearchField({ value, onChangeText, label, ref, onFocus, onBlur, ...input }: SearchFieldProps) {
  const { stacked } = useLayoutInfo();
  const c = useColors();
  const { block, focused, input: focusing } = useFieldFocus({ onFocus, onBlur });
  return (
    <View ref={block} collapsable={false} style={[styles.box, styles.search, { backgroundColor: c.surface, borderColor: focused ? c.accent : c.line }, focused && { boxShadow: `0 0 0 3px ${c.accentSoft}` }]}>
      {stacked ? null : <Icon name="search" size={20} />}
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={c.ink3}
        selectionColor={c.accent}
        cursorColor={c.accent}
        returnKeyType="search"
        autoCorrect={false}
        {...input}
        {...focusing}
        value={value}
        onChangeText={onChangeText}
        style={[styles.input, { color: c.ink, fontFamily: family(500) }]}
      />
      {value ? <IconButton icon="clear" size={20} color="ink2" label={t('a11y.clearText')} onPress={() => onChangeText('')} style={styles.end} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { marginBottom: 6, marginLeft: 2 },
  box: { minHeight: 52, borderRadius: RADIUS.field, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, gap: 8 },
  input: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 8, paddingHorizontal: 0, fontSize: 16 },
  end: { marginRight: -12 },
  under: { marginTop: 6, marginLeft: 2 },
  shrink: { flexShrink: 1 },
  error: { flexDirection: 'row', gap: 6 },
  errorIcon: { paddingTop: 1 },
  search: { minHeight: 48, borderRadius: 24, flex: 1 },
  done: { alignItems: 'flex-end', paddingHorizontal: 8 },
});
