import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import whatsappLogo from './brand/whatsapp.svg';
import { Spinner } from './Spinner';
import './ui.css';

// D460: every button or link that opens WhatsApp is WhatsApp green with WhatsApp's logo before its words.
// The logo is decoration (alt=""), so the accessible name stays the words.
function Logo() {
  return <img className="btn-logo" src={whatsappLogo} alt="" aria-hidden="true" />;
}

export function WhatsAppButton({
  busy = false,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return (
    <button
      {...rest}
      type={type}
      className={`btn btn-whatsapp${className ? ` ${className}` : ''}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy ? <Spinner size={16} /> : <Logo />}
      {children}
    </button>
  );
}

export function WhatsAppLink({ className, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a {...rest} className={`btn btn-whatsapp${className ? ` ${className}` : ''}`} target="_blank" rel="noreferrer">
      <Logo />
      {children}
    </a>
  );
}
