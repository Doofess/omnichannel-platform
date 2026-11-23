import { useId, type Ref, type TextareaHTMLAttributes } from 'react';
import { RequiredMark } from './RequiredMark';
import './ui.css';

/** A labelled multi-line field for a reason: the contract trims it to 1-500 characters. */
export function TextArea({
  label,
  value,
  onChange,
  required = false,
  maxLength = 500,
  error,
  ref,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'value' | 'onChange' | 'maxLength'> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  maxLength?: number;
  error?: string;
  /** The textarea itself, so a dialog can put the cursor in an empty reason. */
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
        {required && !rest.disabled ? <RequiredMark /> : null}
      </label>
      <textarea
        {...rest}
        ref={ref}
        id={id}
        className="textarea"
        value={value}
        maxLength={maxLength}
        required={required}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="field-count" aria-hidden="true">
        {value.length}/{maxLength}
      </span>
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
