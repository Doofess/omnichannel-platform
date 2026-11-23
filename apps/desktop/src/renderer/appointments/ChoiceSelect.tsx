import { useLocale } from '../app/Providers';
import { RequiredMark } from '../ui/RequiredMark';
import './appointments.css';

/** A `disabled` choice is drawn as a disabled option with its `note` after the text. */
export type Choice = { id: string; text: string; disabled?: boolean; note?: string };

/**
 * A labelled `<select>` in the look of the dialogs' fields. Nothing chosen (`value` empty) shows the disabled
 * placeholder "Choose"; the native select gives the screen reader its label, value and disabled state.
 */
export function ChoiceSelect({
  label,
  testId,
  value,
  options,
  onPick,
  disabled = false,
  required = false,
}: {
  label: string;
  testId: string;
  value: string;
  options: readonly Choice[];
  onPick: (id: string) => void;
  disabled?: boolean;
  /** The red star on the label (D503); none on a disabled select. */
  required?: boolean;
}) {
  const { t } = useLocale();
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {required && !disabled ? <RequiredMark /> : null}
      </span>
      <select className="field-input choice-select" data-testid={testId} value={value} disabled={disabled} onChange={(e) => onPick(e.target.value)}>
        {value === '' ? (
          <option value="" disabled>
            {t('common.choose')}
          </option>
        ) : null}
        {options.map((o) => (
          <option key={o.id} value={o.id} disabled={o.disabled}>
            {o.disabled && o.note ? `${o.text} · ${o.note}` : o.text}
          </option>
        ))}
      </select>
    </label>
  );
}
