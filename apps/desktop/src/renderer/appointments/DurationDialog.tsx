import { useEffect, useRef, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import type { Appointment, DurationBody, OverlapConflict } from '@omni/api-contract';
import { formatTime } from '@omni/client-core';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import type { ActingRole } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { FreshNotice, mayDo } from './FreshNotice';
import { OverlapDialog } from './OverlapDialog';
import { changeDuration } from './api';
import { useFreshAppointment } from './useFreshAppointment';
import './appointments.css';

const OVERLAP = 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED';
// The server accepts 15 to 240 minutes in steps of 15 (D168); the phone's SeriesForm uses the same.
const MIN_MINUTES = 15;
const MAX_MINUTES = 240;
const STEP_MINUTES = 15;

export type DurationDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  appt: Appointment;
  onDone: (appt: Appointment) => void;
  /** Someone else changed the appointment first (VERSION_CONFLICT): reload what the owner shows. */
  onConflict?: (() => void) | undefined;
  onClose: () => void;
};

/**
 * Change an appointment's length (D168, phone DurationSheet): minutes in steps of 15, a required reason and the new end
 * time. A member overlap opens the overlap dialog; confirming resends the same body with the server's token.
 */
export function DurationDialog({ open, ...rest }: DurationDialogProps) {
  return open ? <DurationForm {...rest} /> : null;
}

function DurationForm({ branchId, role, appt, onDone, onConflict, onClose }: Omit<DurationDialogProps, 'open'>) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const { fresh, failure: readFailure, reread } = useFreshAppointment(branchId, appt.id, role);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const shownAppt = fresh ?? appt;
  const [picked, setPicked] = useState<number | null>(null);
  const minutes = picked ?? shownAppt.duration_minutes;
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [overlap, setOverlap] = useState<{ conflicts: OverlapConflict[]; token: string; key: string } | null>(null);
  const trimmed = reason.trim();
  const ready = mayDo(fresh, 'duration');
  const changed = ready && minutes !== fresh.duration_minutes;
  const base: DurationBody | null = changed ? { duration_minutes: minutes, expected_version: fresh.version, confirmed: true, reason: trimmed } : null;
  const baseKey = JSON.stringify(base);
  const endsAt = Temporal.Instant.from(shownAppt.starts_at).add({ minutes }).toString();
  const step = (by: number) => setPicked(Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, minutes + by)));

  const { submit, pending, failure, reset } = useSubmit<DurationBody, Appointment>(async (body, m) => {
    const r = await changeDuration(branchId, appt.id, body, role, m);
    if (!alive.current || r.ok || !('problem' in r)) return r;
    const p = r.problem;
    if (p.code === 'VERSION_CONFLICT') {
      await reread();
      if (alive.current) onConflict?.();
    } else if (p.code === OVERLAP && p.overlapConfirmation) {
      setOverlap({ conflicts: (p.conflicts ?? []) as OverlapConflict[], token: p.overlapConfirmation, key: JSON.stringify(body) });
    }
    return r;
  });

  const run = async (token?: string) => {
    if (!alive.current) return;
    if (!base || !trimmed) {
      setAttempted(true);
      if (!trimmed) reasonRef.current?.focus();
      return;
    }
    const r = await submit(token ? { ...base, overlap_confirmation: token } : base);
    if (r?.ok && alive.current) onDone(r.data);
  };
  const closeOverlap = () => {
    reset();
    setOverlap(null);
  };

  const shown = failure && !(failure.kind === 'problem' && failure.code === OVERLAP) ? failure : null;
  const banner = shown ? <Banner tone="danger">{failureText(shown)}</Banner> : null;

  return (
    <>
      <Dialog
        open
        title={t('duration.action')}
        onClose={onClose}
        closeDisabled={pending}
        actions={
          <>
            <Button variant="quiet" onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" busy={pending} disabled={!changed} onClick={() => void run()}>
              {t('duration.confirm')}
            </Button>
          </>
        }
      >
        <div className="book-form">
          {overlap ? null : banner}
          {!ready || readFailure ? <FreshNotice fresh={fresh} failure={readFailure} action="duration" /> : null}
          {ready ? (
            <>
              <div className="length-row">
                <button type="button" className="chip length-step" aria-label={t('standing.minutesLess')} disabled={minutes <= MIN_MINUTES} onClick={() => step(-STEP_MINUTES)}>
                  <span aria-hidden="true">−</span>
                </button>
                <span className="length-value" aria-live="polite">
                  {t('standing.slotMinutes', { n: minutes })}
                </span>
                <button type="button" className="chip length-step" aria-label={t('standing.minutesMore')} disabled={minutes >= MAX_MINUTES} onClick={() => step(STEP_MINUTES)}>
                  <span aria-hidden="true">+</span>
                </button>
              </div>
              <p className="book-meta">{t('duration.newEnd', { time: `⁦${formatTime(endsAt)}⁩` })}</p>
              <TextArea
                ref={reasonRef}
                label={t('appointments.reason')}
                value={reason}
                required
                onChange={setReason}
                {...(attempted && !trimmed ? { error: t('common.reasonRequired') } : {})}
              />
            </>
          ) : null}
        </div>
      </Dialog>
      {overlap ? (
        <OverlapDialog
          open
          conflicts={overlap.conflicts}
          pending={pending}
          banner={banner}
          onClose={closeOverlap}
          onConfirm={() => void run(overlap.key === baseKey ? overlap.token : undefined)}
        />
      ) : null}
    </>
  );
}
