import { useEffect, useRef, type ReactNode } from 'react';
import { useT } from '../app/Providers';
import './ui.css';

/** Native modal <dialog>: focus trap, Esc and the backdrop come from the platform. */
export function Dialog({
  open,
  title,
  onClose,
  children,
  actions,
  size = 'normal',
  closeDisabled = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Buttons in the footer, at the inline end. */
  actions?: ReactNode;
  size?: 'normal' | 'wide';
  /** While a write is pending: Esc and the Close button do nothing. */
  closeDisabled?: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal?.();
    if (!open && el.open) el.close?.();
  }, [open]);
  return (
    <dialog ref={ref} className={size === 'wide' ? 'dialog dialog-wide' : 'dialog'}
      aria-label={title}
      onCancel={(e) => {
        if (closeDisabled) e.preventDefault();
      }}
      onClose={onClose}
    >
      <header className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="banner-dismiss" onClick={onClose} disabled={closeDisabled}>
          {t('common.close')}
        </button>
      </header>
      <div className="dialog-body">{open ? children : null}</div>
      {open && actions ? <footer className="dialog-actions">{actions}</footer> : null}
    </dialog>
  );
}
