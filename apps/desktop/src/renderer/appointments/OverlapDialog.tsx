import type { ReactNode } from 'react';
import type { OverlapConflict } from '@omni/api-contract';
import { formatRange, localDate } from '@omni/client-core';
import { useT } from '../app/Providers';
import { useDateText } from '../calendar/dates';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import './appointments.css';

/**
 * Staff booking a member who already has an appointment then (D123): lists the clashing times, in Jerusalem time,
 * and asks first. Confirming resends the same booking with the server's confirmation token.
 */
export function OverlapDialog({
  open,
  conflicts,
  onConfirm,
  onClose,
  pending,
  banner,
}: {
  open: boolean;
  conflicts: readonly OverlapConflict[];
  onConfirm: () => void;
  onClose: () => void;
  pending: boolean;
  /** A failure of the confirming write (a network error, a refusal), shown above the list. */
  banner?: ReactNode;
}) {
  const t = useT();
  const dates = useDateText();
  return (
    <Dialog
      open={open}
      title={t('appointments.overlapTitle')}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} onClick={onConfirm}>
            {t('appointments.overlapConfirm')}
          </Button>
        </>
      }
    >
      {banner}
      <p className="appt-lead">{t('appointments.overlapBody')}</p>
      <ul className="overlap-list">
        {conflicts.map((c) => (
          <li key={`${c.starts_at}-${c.appointment_id ?? ''}`}>
            {dates.day(localDate(c.starts_at))} <bdi dir="ltr">{formatRange(c.starts_at, c.ends_at)}</bdi>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
