/**
 * Required fields (pattern: A001 `Fields.tsx`, A008 `firstErrorField`). Save is never dead without a word: it checks, gives
 * every field its error and puts the cursor into the first one; `KeyboardScrollView` then brings it into sight.
 *
 *   const form = useFormCheck(['host', 'share'], () => ({ host: host.trim() ? null : t('…enterAddress') }));
 *   <Field {...form.field('host')} onChangeText={(v) => { setHost(v); form.changed('host'); }} />
 *   <Button label="Save" onPress={() => form.submit() && void save()} />
 */
import { useRef, useState, type ComponentRef } from 'react';
import type { TextInputProps, View } from 'react-native';

import { reportFieldFocus } from './keyboard';
import { IS_IOS } from './platform';

type Errors<K extends string> = Partial<Record<K, string | null>>;
interface Focusable {
  focus(): void;
}

/** First field with an error, in the order they are on screen. */
export const firstErrorField = <K extends string>(order: readonly K[], errors: Partial<Record<K, unknown>>): K | null => order.find((k) => errors[k]) ?? null;

export function useFormCheck<K extends string>(order: readonly K[], check: () => Errors<K>) {
  const [errors, setErrors] = useState<Errors<K>>({});
  const inputs = useRef(new Map<K, Focusable>());
  /** Shows these errors, also ones the server found ("Wrong user name or password."). true = there are none. */
  const show = (found: Errors<K>): boolean => {
    setErrors(found);
    const first = firstErrorField(order, found);
    if (first) inputs.current.get(first)?.focus();
    return !first;
  };
  return {
    errors,
    show,
    /** For Save. */
    submit: () => show(check()),
    /** The person is correcting it: the error goes at once and comes back only with the next Save. */
    changed: (name: K) => setErrors((e) => (e[name] ? { ...e, [name]: null } : e)),
    field: (name: K) => ({
      error: errors[name] ?? null,
      ref: (input: Focusable | null) => {
        if (input) inputs.current.set(name, input);
        else inputs.current.delete(name);
      },
    }),
  };
}

/**
 * One text field. `block` goes on the View around label, box and error (with `collapsable={false}`): all of it is scrolled
 * above the keyboard, not only the box.
 */
export function useFieldFocus({ onFocus, onBlur }: Pick<TextInputProps, 'onFocus' | 'onBlur'> = {}) {
  const [focused, setFocused] = useState(false);
  const block = useRef<ComponentRef<typeof View>>(null);
  const input: Required<Pick<TextInputProps, 'onFocus' | 'onBlur'>> = {
    onFocus: (e) => {
      setFocused(true);
      reportFieldFocus(block.current);
      onFocus?.(e);
    },
    onBlur: (e) => {
      setFocused(false);
      onBlur?.(e);
    },
  };
  return { block, focused, input };
}

/** The iPhone number pads have no Return key (A001 iOS-07): such a field needs a "Done" bar above them. */
export const needsDoneBar = (k: TextInputProps['keyboardType']) => IS_IOS && (k === 'number-pad' || k === 'decimal-pad' || k === 'numeric' || k === 'phone-pad');
