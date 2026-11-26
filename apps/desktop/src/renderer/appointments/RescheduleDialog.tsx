import { useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, MoveBody, OverlapConflict, Provider } from '@omni/api-contract';
import { formatTime, localDate } from '@omni/client-core';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { fetchProviders, type ActingRole } from '../calendar/api';
import { useDateText } from '../calendar/dates';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { RequiredMark } from '../ui/RequiredMark';
import { TextArea } from '../ui/TextArea';
import { FreshNotice, mayDo } from './FreshNotice';
import { OverlapDialog } from './OverlapDialog';
import { TimePicker } from './TimePicker';
import { move } from './api';
import { useFreshAppointment } from './useFreshAppointment';
import './appointments.css';

// The time was taken, or is no longer offered: clear only the chosen time and read the week again (phone Review Focus 3).
const SLOT_GONE = new Set(['SLOT_UNAVAILABLE', 'OUTSIDE_AVAILABILITY', 'PROVIDER_UNAVAILABLE']);
const OVERLAP = 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED';

export type RescheduleProps = {
  open: boolean;
  /** `move`: the same provider and type at another time (ruling 9). `handoff`: another trainer, D136. */
  mode: 'move' | 'handoff';
  branchId: string;
  role: ActingRole;
  appt: Appointment;
  initialStartsAt?: string | undefined;
  onDone: (appt: Appointment) => void;
  onConflict?: (() => void) | undefined;
  onClose: () => void;
};

type Step = 'form' | 'confirm' | 'overlap';

/**
 * Move or hand off one appointment (the phone's MoveForm and HandoffForm). It re-reads the appointment on open and
 * uses that answer's version and allowed actions. The reason is required; a confirmation then sends the body with
 * `confirmed: true`. A VERSION_CONFLICT goes back to the form with its text, re-reads the appointment and tells the
 * owner to reload the calendar; nothing is resent until a new press and a new confirmation, which carry the new
 * version. Mount it while open.
 */
export function RescheduleDialog(props: RescheduleProps) {
  const { open, ...rest } = props;
  return open ? <RescheduleForm {...rest} /> : null;
}

function RescheduleForm({ mode, branchId, role, appt, initialStartsAt, onDone, onConflict, onClose }: Omit<RescheduleProps, 'open'>) {
  const { t, lang } = useLocale();
  const dates = useDateText();
  const failureText = useFailureText();
  const handoff = mode === 'handoff';
  const { fresh, failure: readFailure, reread } = useFreshAppointment(branchId, appt.id, role);

  // Nothing is sent on from this dialog once it has unmounted (the session ended, or it was closed): resends start from
  // a press, and this stops a late answer from opening a step or reporting a result.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // ---- who: a hand-off picks another trainer
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [providersFailure, setProvidersFailure] = useState<Failure | null>(null);
  useEffect(() => {
    if (!handoff) return;
    let live = true;
    void fetchProviders(branchId, role).then((r) => {
      if (!live) return;
      setProvidersFailure(failureOf(r));
      if (r.ok) setProviders(r.data);
    });
    return () => {
      live = false;
    };
  }, [handoff, branchId, role]);
  const currentProvider = (fresh ?? appt).provider.staff_id;
  const trainers = useMemo(
    () => (providers ?? []).filter((p) => p.id !== currentProvider && p.provider_profiles.some((x) => x.enabled && x.kind === 'trainer')),
    [providers, currentProvider],
  );
  const [target, setTarget] = useState<string | null>(null);
  const targetName = trainers.find((p) => p.id === target)?.display_name ?? '';
  const providerId = handoff ? target : currentProvider;

  // ---- when
  const [time, setTime] = useState<string | null>(initialStartsAt ?? null);
  const [anchor, setAnchor] = useState(initialStartsAt ? localDate(initialStartsAt) : undefined);
  const [timeFree, setTimeFree] = useState<boolean | null>(null);
  const [pickerKey, setPickerKey] = useState(0);

  // ---- why
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  // A press with something missing explains it instead of the button being grey; the lines clear as it is filled in.
  const [attempted, setAttempted] = useState(false);

  // ---- send
  const [step, setStep] = useState<Step>('form');
  const [overlap, setOverlap] = useState<{ conflicts: OverlapConflict[]; token: string; key: string } | null>(null);
  const ready = mayDo(fresh, 'move');
  const base: MoveBody | null =
    ready && time && timeFree !== false && trimmed && (!handoff || target)
      ? {
          ...(handoff && target ? { provider_staff_id: target } : {}),
          starts_at: time,
          expected_version: fresh.version,
          confirmed: true,
          reason: trimmed,
        }
      : null;
  const baseKey = JSON.stringify(base);

  const { submit, pending, failure, reset } = useSubmit<MoveBody, Appointment>(async (body, m) => {
    const r = await move(branchId, appt.id, body, role, m);
    if (!alive.current || r.ok || !('problem' in r)) return r;
    const p = r.problem;
    if (p.code === 'VERSION_CONFLICT') {
      // The confirmation was for a version that is gone: back to the form, which shows the conflict beside the
      // appointment as it is now (or the not-allowed state if the re-read lost move). A new press asks again.
      await reread();
      if (alive.current) {
        setStep('form');
        setOverlap(null);
        onConflict?.();
      }
    } else if (SLOT_GONE.has(p.code)) {
      if (time) setAnchor(localDate(time));
      setTime(null);
      setPickerKey((n) => n + 1);
      setStep('form');
      setOverlap(null);
    } else if (p.code === OVERLAP && p.overlapConfirmation) {
      setOverlap({ conflicts: (p.conflicts ?? []) as OverlapConflict[], token: p.overlapConfirmation, key: JSON.stringify(body) });
      setStep('overlap');
    }
    return r;
  });

  const run = async (token?: string) => {
    if (!base || !alive.current) return;
    const r = await submit(token ? { ...base, overlap_confirmation: token } : base);
    if (r?.ok && alive.current) onDone(r.data);
  };

  const closeSteps = () => {
    reset();
    setStep('form');
    setOverlap(null);
  };

  const shown = failure && !(failure.kind === 'problem' && failure.code === OVERLAP) ? failure : null;
  const banner = shown ? <Banner tone="danger">{failureText(shown)}</Banner> : null;
  const shownAppt = fresh ?? appt;
  const typeName = lang === 'he' ? shownAppt.type.name_he : (shownAppt.type.name_en ?? shownAppt.type.name_he);
  const memberName = shownAppt.member.display_name ?? '';
  const when = time ? { day: dates.day(localDate(time)), time: `⁦${formatTime(time)}⁩` } : null;
  const summary = when
    ? handoff
      ? t('handoff.summary', { type: typeName, name: memberName, trainer: targetName, ...when })
      : t('appointments.moveSummary', { type: typeName, name: memberName, ...when })
    : '';

  const title = t(handoff ? 'handoff.title' : 'appointments.moveTitle');
  const press = () => {
    if (!base) {
      setAttempted(true);
      if (!trimmed) reasonRef.current?.focus();
      return;
    }
    reset();
    setStep('confirm');
  };

  return (
    <>
      <Dialog
        open
        size="wide"
        title={title}
        onClose={onClose}
        closeDisabled={pending}
        actions={
          <>
            <Button variant="quiet" onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={press} disabled={!ready}>
              {t(handoff ? 'handoff.action' : 'appointments.moveAction')}
            </Button>
          </>
        }
      >
        <div className="book-form">
          {providersFailure ? <Banner tone="danger">{failureText(providersFailure)}</Banner> : null}
          {step === 'form' ? banner : null}
          {!ready || readFailure ? <FreshNotice fresh={fresh} failure={readFailure} action="move" /> : null}
          {ready ? (
            <>
              {handoff ? (
                <fieldset className="book-group">
                  <legend>
                    {t('handoff.choose')}
                    <RequiredMark />
                  </legend>
                  <div className="chip-row">
                    {trainers.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="chip"
                        data-trainer={p.id}
                        aria-pressed={p.id === target}
                        onClick={() => {
                          setTarget(p.id);
                          setTime(null);
                        }}
                      >
                        {p.display_name}
                      </button>
                    ))}
                  </div>
                  {providers !== null && trainers.length === 0 ? <p className="appt-note">{t('handoff.none')}</p> : null}
                  {attempted && !target ? <p className="field-error">{t('reassign.pickRequired')}</p> : null}
                </fieldset>
              ) : null}
              {providerId ? (
                <div className="book-group">
                  <TimePicker
                    required
                    key={`${pickerKey}|${providerId}`}
                    branchId={branchId}
                    role={role}
                    providerId={providerId}
                    typeId={fresh.type.id}
                    durationMinutes={fresh.duration_minutes}
                    value={time}
                    onChange={setTime}
                    onValueFree={setTimeFree}
                    excludeAppointmentId={appt.id}
                    sendDuration
                    publishedOnly={handoff}
                    {...(anchor ? { initialDate: anchor } : {})}
                  />
                  {attempted && !time ? <p className="field-error">{t('appointments.timeRequired')}</p> : null}
                </div>
              ) : null}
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

      {step === 'confirm' ? (
        <ConfirmDialog
          open
          title={t(handoff ? 'handoff.confirmTitle' : 'appointments.moveConfirmTitle')}
          body={
            handoff ? (
              <>
                {summary}
                <br />
                {t('handoff.notify')}
              </>
            ) : (
              summary
            )
          }
          confirmLabel={t(handoff ? 'handoff.confirm' : 'appointments.moveConfirm')}
          pending={pending}
          failure={shown}
          onClose={closeSteps}
          onConfirm={() => void run()}
        />
      ) : null}
      {step === 'overlap' && overlap ? (
        <OverlapDialog
          open
          conflicts={overlap.conflicts}
          pending={pending}
          banner={banner}
          onClose={closeSteps}
          onConfirm={() => void run(overlap.key === baseKey ? overlap.token : undefined)}
        />
      ) : null}
    </>
  );
}
