import type { Locality } from '@omni/api-contract';
import { CITY_MATCH_MAX, localityName, matchLocalities } from '@omni/client-core/localities';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { useLocale } from '../app/Providers';
import { RequiredMark } from './RequiredMark';
import './ui.css';

/**
 * The city of the home address (D507): one text field with an ARIA combobox over the government's list. While it has focus,
 * holds text and no city is picked, the matches (at most 50) are listed under it, or the no-match line when there are none.
 * A click, or Arrow keys and Enter, pick one: `onPick` gets it and the caller writes its name and code. Typing calls `onText`
 * (the caller clears the code); Escape closes the list. `localities` is null while the list loads or when loading failed: no
 * list and no no-match line then, and the field stays editable (the address can still be cleared). Test ids: `testId`,
 * `<testId>-option-<code>`, `<testId>-none`.
 */
export function CityCombobox({
  label,
  value,
  cityCode,
  localities,
  onText,
  onPick,
  required,
  error,
  disabled,
  testId,
}: {
  label: string;
  /** The text in the field: a picked city's name, or text typed and not picked. */
  value: string;
  cityCode: number | null;
  localities: readonly Locality[] | null;
  onText: (text: string) => void;
  onPick: (locality: Locality) => void;
  /** The red star (D503). */
  required?: boolean | undefined;
  error?: string | undefined;
  disabled?: boolean | undefined;
  testId?: string | undefined;
}) {
  const { lang, t } = useLocale();
  const id = useId();
  const listId = `${id}-list`;
  const errorId = `${id}-error`;
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);

  const open = focused && !dismissed && !disabled && cityCode === null && value.trim() !== '' && localities !== null;
  const matches = open ? matchLocalities(localities, value, lang, CITY_MATCH_MAX) : [];
  const listed = matches.length > 0;
  const optionId = (i: number) => `${id}-option-${i}`;

  // The list scrolls (it holds up to 50 rows), so the row an arrow key moves to is brought into view.
  const activeId = listed && active >= 0 ? `${id}-option-${active}` : null;
  useEffect(() => {
    if (activeId !== null) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const pick = (l: Locality) => {
    setActive(-1);
    setDismissed(false);
    onPick(l);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!listed) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a < 0 ? (step > 0 ? 0 : matches.length - 1) : (a + step + matches.length) % matches.length));
    } else if (e.key === 'Enter') {
      const m = matches[active];
      if (listed && m) {
        e.preventDefault();
        pick(m);
      }
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setDismissed(true);
      setActive(-1);
    }
  };

  return (
    <div className="field city-combobox">
      <label htmlFor={`${id}-input`} className="field-label">
        {label}
        {required && !disabled ? <RequiredMark /> : null}
      </label>
      <input
        id={`${id}-input`}
        className="field-input"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listed}
        aria-controls={listId}
        aria-activedescendant={listed && active >= 0 ? optionId(active) : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        autoComplete="off"
        placeholder={t('details.citySearch')}
        data-testid={testId}
        disabled={disabled}
        value={value}
        onChange={(e) => {
          setActive(-1);
          setDismissed(false);
          onText(e.target.value);
        }}
        onKeyDown={onKey}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
      <ul id={listId} role="listbox" aria-label={label} className="city-list" hidden={!listed}>
        {matches.map((l, i) => (
          <li
            key={l.code}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            data-active={i === active || undefined}
            data-testid={testId ? `${testId}-option-${l.code}` : undefined}
            className="city-option"
            // Keeps the focus in the field, so the list is still there when the click lands.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(l)}
          >
            {localityName(l, lang)}
          </li>
        ))}
      </ul>
      {open && !listed ? (
        <p className="city-none" data-testid={testId ? `${testId}-none` : undefined}>
          {t('details.cityNone')}
        </p>
      ) : null}
    </div>
  );
}
