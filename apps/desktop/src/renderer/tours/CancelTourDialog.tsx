import { useEffect, useId, useRef, useState } from 'react';
import type { CancelTourBody, Tour } from '@omni/api-contract';
import { TOUR_CANCEL_REASONS } from '@omni/booking-domain';
import { formatTime } from '@omni/client-core';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import type { ActingRole } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { RequiredMark } from '../ui/RequiredMark';
import { TextArea } from '../ui/TextArea';
import { cancelTour } from './api';
import './tours.css';

type Reason = (typeof TOUR_CANCEL_REASONS)[number];

/**
 * Cancels a tour with a required reason (D402): the guest cancelled, nobody answered, or other. The note is offered
 * for Other only and is optional. Confirm waits for a reason. A cancelled tour is never a no-show (D401).
 */
export function CancelTourDialog({
  branchId,
  role,
  tour,
  onDone,
  onConflict,
  onClose,
}: {
  branchId: string;
  role: ActingRole;
  tour: Tour;
  onDone: (tour: Tour) => void;
  onConflict?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const reasonLabelId = useId();
  const failureText = useFailureText();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState('');

  const { submit, pending, failure } = useSubmit<CancelTourBody, Tour>(async (body, m) => {
    const r = await cancelTour(branchId, tour.id, body, role, m);
    if (alive.current && !r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict?.();
    return r;
  });

  const confirm = async () => {
    if (!reason || pending) return;
    const trimmed = note.trim();
    const body: CancelTourBody = { expected_version: tour.version, reason, ...(reason === 'other' && trimmed ? { note: trimmed } : {}) };
    const r = await submit(body);
    if (r?.ok && alive.current) onDone(r.data);
  };

  return (
    <Dialog
      open
      title={t('tours.cancelTitle')}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <Button variant="danger" busy={pending} disabled={reason === null} onClick={() => void confirm()}>
          {t('appointments.cancelConfirm')}
        </Button>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        <p className="appt-lead">{t('tours.confirmCancel', { time: formatTime(tour.starts_at) })}</p>
        {/* The reason choice is required (D503): a visible label holds the star, and names the group. */}
        <span id={reasonLabelId} className="field-label" data-testid="tour-reason-label">
          {t('appointments.reason')}
          <RequiredMark />
        </span>
        <div className="tour-reasons" role="radiogroup" aria-labelledby={reasonLabelId}>
          {TOUR_CANCEL_REASONS.map((r) => (
            <label key={r} className="check-row">
              <input type="radio" name="tour-cancel-reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
              <span>{t(`tours.reason.${r}`)}</span>
            </label>
          ))}
        </div>
        {reason === 'other' ? <TextArea label={t('tours.note')} value={note} onChange={setNote} /> : null}
      </div>
    </Dialog>
  );
}
