import { useRef, useState, type ReactNode } from 'react';
import { useT } from '../app/Providers';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import './appointments.css';

/** A manager books without taking a workout from the package: a reason of 1 to 500 characters is required. */
export function OverrideDialog({
  open,
  onConfirm,
  onClose,
  pending = false,
  banner,
  counselling = false,
}: {
  open: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  pending?: boolean;
  banner?: ReactNode;
  /** A counselling meeting: the copy names the counselling session, not a workout. */
  counselling?: boolean;
}) {
  const t = useT();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const trimmed = reason.trim();
  const confirm = () => {
    if (!trimmed) {
      setMissing(true);
      reasonRef.current?.focus();
      return;
    }
    onConfirm(trimmed);
  };
  return (
    <Dialog
      open={open}
      title={t(counselling ? 'appointments.overrideOfferCounselling' : 'appointments.overrideOffer')}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} onClick={confirm}>
            {t('appointments.bookConfirm')}
          </Button>
        </>
      }
    >
      {banner}
      <p className="appt-lead">{t(counselling ? 'appointments.overrideHelpCounselling' : 'appointments.overrideHelp')}</p>
      <TextArea
        ref={reasonRef}
        label={t('appointments.reason')}
        value={reason}
        required
        onChange={(v) => {
          setReason(v);
          if (v.trim()) setMissing(false);
        }}
        {...(missing ? { error: t('common.reasonRequired') } : {})}
      />
    </Dialog>
  );
}
