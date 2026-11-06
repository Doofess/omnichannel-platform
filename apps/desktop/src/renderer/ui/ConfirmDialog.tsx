import type { ReactNode } from 'react';
import { useFailureText, type Failure } from '../app/failure';
import { useT } from '../app/Providers';
import { Banner } from './Banner';
import { Button } from './Button';
import { Dialog } from './Dialog';

/** A yes/no question before a write. Confirm is disabled and busy while the write is pending; a failure shows inside. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  confirmDisabled = false,
  tone,
  onConfirm,
  pending,
  closeDisabled = pending,
  failure,
  onClose,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  /** The question can no longer be answered (it went stale): Confirm stays off. */
  confirmDisabled?: boolean;
  tone?: 'danger';
  onConfirm: () => void;
  pending: boolean;
  /** Cancel, Esc and Close stay off. Defaults to `pending`; a long-running write that may be hidden passes false. */
  closeDisabled?: boolean;
  failure: Failure | null;
  onClose: () => void;
}) {
  const t = useT();
  const failureText = useFailureText();
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      closeDisabled={closeDisabled}
      actions={
        <>
          <Button variant="quiet" onClick={onClose} disabled={closeDisabled}>
            {t('common.cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} busy={pending} disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="confirm-body">{body}</div>
      {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
    </Dialog>
  );
}
