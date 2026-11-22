import type { ButtonHTMLAttributes } from 'react';
import { ButtonIcon, type ButtonIconName } from './ButtonIcon';
import { Spinner } from './Spinner';
import './ui.css';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

export function Button({
  variant = 'secondary',
  busy = false,
  icon,
  mark,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; busy?: boolean; icon?: ButtonIconName; mark?: 'whatsapp' }) {
  return (
    <button
      {...rest}
      type={type}
      className={`btn btn-${variant}${className ? ` ${className}` : ''}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy ? <Spinner size={16} /> : mark ? <span className={`btn-mark btn-mark-${mark}`} aria-hidden="true" data-mark={mark} /> : icon ? <ButtonIcon name={icon} filled={variant === 'primary' || variant === 'danger'} /> : null}
      {children}
    </button>
  );
}
