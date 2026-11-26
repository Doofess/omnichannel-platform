import { useLayoutEffect, useRef, type Ref } from 'react';
import { formatPhoneTyping, phoneChars, PHONE_EXAMPLE } from '@omni/client-core';
import { TextField, type TextFieldProps } from './TextField';

type PhoneFieldProps = Omit<TextFieldProps, 'value' | 'onChange' | 'type' | 'dir'> & {
  /** The held characters: digits and an optional leading `+` (S16). Dashes in a seed are dropped. */
  value: string;
  onValueChange: (held: string) => void;
};

const isSeparator = (ch: string | undefined) => ch === ' ' || ch === '-';

/** The caret position just after the n-th held character (a digit or the `+`) of the shown text. */
function caretAfter(shown: string, n: number): number {
  if (n <= 0) return 0;
  let count = 0;
  for (let i = 0; i < shown.length; i += 1) {
    if (shown[i] !== ' ' && shown[i] !== '-') count += 1;
    if (count === n) return i + 1;
  }
  return shown.length;
}

/**
 * A phone input (S16): it holds the digits and a leading `+` and shows them with the dashes of `formatPhoneTyping`.
 * The caret is kept by counting held characters, and Backspace or Delete next to a dash removes the digit across it.
 */
export function PhoneField({ value, onValueChange, ref, onKeyDown, placeholder, ...rest }: PhoneFieldProps) {
  const inner = useRef<HTMLInputElement | null>(null);
  const pending = useRef<number | null>(null);
  const held = phoneChars(value);
  const shown = formatPhoneTyping(held);

  useLayoutEffect(() => {
    const el = inner.current;
    if (pending.current !== null && el) {
      const at = caretAfter(shown, pending.current);
      el.setSelectionRange(at, at);
    }
    pending.current = null;
  });

  const setRef: Ref<HTMLInputElement> = (el) => {
    inner.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };

  const change = (el: HTMLInputElement) => {
    const next = phoneChars(el.value);
    const before = phoneChars(el.value.slice(0, el.selectionStart ?? el.value.length)).length;
    if (next === held) {
      // No render follows: put the shown text back and the caret where it was, before React restores the value.
      el.value = shown;
      const at = caretAfter(shown, before);
      el.setSelectionRange(at, at);
      return;
    }
    pending.current = before;
    onValueChange(next);
  };

  const keyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    const el = e.currentTarget;
    const start = el.selectionStart;
    if (start === null || start !== el.selectionEnd) return;
    const k = phoneChars(shown.slice(0, start)).length;
    let at: number | null = null;
    if (e.key === 'Backspace' && start > 0 && isSeparator(shown[start - 1]) && k > 0) at = k - 1;
    else if (e.key === 'Delete' && isSeparator(shown[start]) && k < held.length) at = k;
    if (at === null) return;
    e.preventDefault();
    pending.current = at;
    onValueChange(held.slice(0, at) + held.slice(at + 1));
  };

  return (
    <TextField
      {...rest}
      ref={setRef}
      type="tel"
      dir="ltr"
      placeholder={placeholder ?? PHONE_EXAMPLE}
      value={shown}
      onChange={(e) => change(e.currentTarget)}
      onKeyDown={keyDown}
    />
  );
}
