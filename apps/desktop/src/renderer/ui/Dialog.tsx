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
  showClose = true,
  className,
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
  /** The header's Close button. A window with its own single Close button turns it off. */
  showClose?: boolean;
  /** Extra classes on the <dialog>. */
  className?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  // Set when the component closes the element itself (the `open` prop went false): the `close` event that follows is ours.
  // Browsers fire it in a later task, so it is cleared by the handler, not right after `close()`.
  const closing = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal?.();
      // showModal() moves the focus to the first control, after React's autoFocus already ran: a field marked
      // `data-autofocus` takes it back (the trainer's member search, D472).
      el.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && el.open) {
      closing.current = true;
      el.close?.();
    }
  }, [open]);
  return (
    <dialog ref={ref} className={`${size === 'wide' ? 'dialog dialog-wide' : 'dialog'}${className ? ` ${className}` : ''}`}
      aria-label={title}
      onCancel={(e) => {
        if (closeDisabled) e.preventDefault();
      }}
      onClose={(e) => {
        // While a write is pending Esc must do nothing. The first Esc is cancelled in `onCancel`; Chromium may make
        // the next one non-cancelable, so the dialog closes anyway: open it again instead of reporting the close.
        const el = e.currentTarget;
        const ours = closing.current;
        closing.current = false;
        if (closeDisabled && !ours) {
          if (!el.open) el.showModal?.();
          return;
        }
        onClose();
      }}
    >
      <header className="dialog-head">
        <h2>{title}</h2>
        {showClose ? (
          <button type="button" className="banner-dismiss" onClick={onClose} disabled={closeDisabled}>
            {t('common.close')}
          </button>
        ) : null}
      </header>
      <div className="dialog-body">{open ? children : null}</div>
      {open && actions ? <footer className="dialog-actions">{actions}</footer> : null}
    </dialog>
  );
}
