import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { StringKey } from '@omni/strings';
import { useLocale } from '../app/Providers';

/** Digit boxes, always left to right. A paste fills every box; `onComplete` fires when the last digit arrives. */
export function CodeBoxes({
  length,
  value,
  disabled = false,
  masked = false,
  label = 'auth.code.box',
  onChange,
  onComplete,
}: {
  length: number;
  value: string;
  disabled?: boolean;
  /** A PIN: the boxes are password inputs and never offered for autofill. */
  masked?: boolean;
  /** The per-box accessible name; `auth.pin.box` for PINs. */
  label?: StringKey;
  onChange: (value: string) => void;
  onComplete: (value: string) => void;
}) {
  const { t } = useLocale();
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const focusBox = (i: number) => boxes.current[Math.max(0, Math.min(length - 1, i))]?.focus();

  // Disabled inputs lose focus; when the boxes come back empty (after a wrong code) the cursor returns to the first.
  useEffect(() => {
    if (!disabled && value === '') boxes.current[0]?.focus();
  }, [disabled, value]);

  const update = (next: string) => {
    onChange(next);
    if (next.length === length) onComplete(next);
  };

  const change = (i: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (digits === '') {
      update(value.slice(0, i) + value.slice(i + 1));
      return;
    }
    update((value.slice(0, i) + digits).slice(0, length));
    focusBox(Math.min(i + digits.length, length - 1));
  };

  const paste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const digits = e.clipboardData.getData('text').replace(/\D/g, '');
    if (!digits) return;
    const next = (value.slice(0, i) + digits).slice(0, length);
    update(next);
    focusBox(Math.min(next.length, length - 1));
  };

  const keyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !value[i] && i > 0) {
      e.preventDefault();
      update(value.slice(0, i - 1) + value.slice(i));
      focusBox(i - 1);
    }
  };

  return (
    <div className="code-boxes" dir="ltr">
      {Array.from({ length }, (_, i) => (
        <input
          key={i}
          ref={(el) => {
            boxes.current[i] = el;
          }}
          className="code-box"
          type={masked ? 'password' : 'text'}
          inputMode="numeric"
          autoComplete={i === 0 && !masked ? 'one-time-code' : 'off'}
          autoFocus={i === 0}
          aria-label={t(label, { n: i + 1 })}
          value={value[i] ?? ''}
          disabled={disabled}
          onChange={(e) => change(i, e.target.value)}
          onPaste={(e) => paste(i, e)}
          onKeyDown={(e) => keyDown(i, e)}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}
