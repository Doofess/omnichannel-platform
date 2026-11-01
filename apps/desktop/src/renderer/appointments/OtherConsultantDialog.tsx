import type { ReactNode } from 'react';
import { useT } from '../app/Providers';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import './appointments.css';

/**
 * A counselling meeting with a consultant other than the member's regular one (plan 21, ruling 6): names both and asks
 * first. Booking anyway resends the same booking with `other_consultant_confirmed`; going back changes nothing.
 */
export function OtherConsultantDialog({
  open,
  member,
  assigned,
  chosen,
  onConfirm,
  onClose,
  pending = false,
  banner,
}: {
  open: boolean;
  member: string;
  assigned: string;
  chosen: string;
  onConfirm: () => void;
  onClose: () => void;
  pending?: boolean;
  banner?: ReactNode;
}) {
  const t = useT();
  return (
    <Dialog
      open={open}
      title={t('booking.otherConsultantTitle')}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            {t('common.back')}
          </Button>
          <Button variant="primary" busy={pending} onClick={onConfirm}>
            {t('booking.otherConsultantConfirm')}
          </Button>
        </>
      }
    >
      {banner}
      <p className="appt-lead">{t('booking.otherConsultantBody', { member, assigned, chosen })}</p>
    </Dialog>
  );
}
