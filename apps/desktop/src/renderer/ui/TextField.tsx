import { useId, type InputHTMLAttributes, type Ref } from 'react';
import { RequiredMark } from './RequiredMark';
import './ui.css';

export type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'required'> & { label: string; error?: string | undefined; /** The red star (D503); not the HTML attribute, so no browser bubble. */ required?: boolean | undefined; ref?: Ref<HTMLInputElement> | undefined };

export function TextField({
  label,
  error,
  required,
  ...rest
}: TextFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
        {required && !rest.disabled && !rest.readOnly ? <RequiredMark /> : null}
      </label>
      <input
        {...rest}
        id={id}
        className="field-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
