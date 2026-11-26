import { useEffect, useId, useRef, useState, type Ref } from 'react';
import type { AppointmentType, ChangeSeriesBody, CreateSeriesBody, Member, SeriesWriteResult, StandingSeries, StopSeriesBody } from '@omni/api-contract';
import { clampMinutes, gridTimes, MAX_MINUTES, MIN_MINUTES, STEP_MINUTES } from '@omni/client-core';
import type { StaffPowers } from '@omni/client-core/staff';
import type { StringKey } from '@omni/strings';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { fetchAppointmentTypes } from '../appointments/api';
import { memberTypeOptions, type TypeBlock } from '../appointments/choices';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { RequiredMark } from '../ui/RequiredMark';
import { TextArea } from '../ui/TextArea';
import { changeSeries, createSeries, stopSeries, type ActingRole } from './api';
import { useSummaryLines } from './standingText';
import { useConflictBlock } from './useConflictBlock';
import '../appointments/appointments.css';

const MAX_SLOTS = 14;
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const TIMES = gridTimes();

type Row = { weekday: number | null; time: string; minutes: number | null };
type Booked = 'keep' | 'cancel';

/**
 * A manager always gives a reason. Cancelling booked sessions without being able to return the workouts files one
 * no-charge request each, and the API wants the reason for it (D311) from any role without `credits.cancel_no_charge`.
 */
const needsReason = (staff: StaffPowers, booked: Booked | null, noChargeCancel: boolean | undefined): boolean =>
  staff.managesAvailability || (booked === 'cancel' && !noChargeCancel);

type Common = {
  branchId: string;
  role: ActingRole;
  /** The acting role's staff powers: `availability.manage_any` always gives a reason (D335). */
  staff: StaffPowers;
  /** The acting role may cancel a workout without charge (`credits.cancel_no_charge`). */
  noChargeCancel?: boolean | undefined;
  member: Member;
  /** The trainer profile whose series these are. */
  profileId: string;
  /**
   * The series list has been read since the last reload. Until then the version a press would send may be old, so the
   * save button waits (after a VERSION_CONFLICT the page reads it again).
   */
  fresh: boolean;
  /** A VERSION_CONFLICT: read the member and the series again; the input stays. */
  onConflict: () => void;
  /** The write went through: the summary window's lines. */
  onDone: (lines: string[]) => void;
  onClose: () => void;
};

/** The two radio rows for sessions already booked: keep is the default, cancel notifies the members. */
function BookedChoice({ value, onChange, disabled }: { value: Booked; onChange: (v: Booked) => void; disabled: boolean }) {
  const { t } = useLocale();
  const name = useId();
  const rows: [Booked, StringKey, StringKey][] = [
    ['keep', 'standing.keep', 'standing.keepExplain'],
    ['cancel', 'standing.cancelBooked', 'standing.cancelExplain'],
  ];
  return (
    <div className="series-booked" role="radiogroup" aria-label={t('standing.bookedFuture')}>
      <p className="appt-lead">{t('standing.bookedFuture')}</p>
      {rows.map(([v, title, explain]) => (
        <label key={v} className="check-row series-choice">
          <input type="radio" name={name} value={v} checked={value === v} disabled={disabled} onChange={() => onChange(v)} />
          <span>
            <strong>{t(title)}</strong>
            <span className="series-explain">{t(explain)}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** A provider-management role (`availability.manage_any`) must give a reason (the contract allows none for a trainer keeping the booked sessions); the line says so, in the viewer's own form. */
function ReasonField({
  always,
  value,
  onChange,
  missing,
  fieldRef,
  required,
}: {
  always: boolean;
  /** The form's own rule (needsReason): the red star only while it refuses a send without one. */
  required: boolean;
  value: string;
  onChange: (v: string) => void;
  missing: boolean;
  fieldRef: Ref<HTMLTextAreaElement>;
}) {
  const { t } = useLocale();
  return (
    <>
      <TextArea ref={fieldRef} label={t('appointments.reason')} value={value} onChange={onChange} required={required} {...(missing ? { error: t('common.reasonRequired') } : {})} />
      {always ? <p className="appt-note">{t('standing.managerReason')}</p> : null}
    </>
  );
}

/**
 * Add or change a member's standing weekly times (phone `SeriesForm`, ruling 7, D188-D191): the type, then 1 to 14 times
 * on the 30-minute grid, each with a weekday, a start and a length. A manager must give a reason. A change asks what
 * happens to sessions already booked (default keep). A press with a day or time missing shows a line and sends nothing
 * (D237). The times are Asia/Jerusalem wall time and go out as typed. Mount it only while it is open.
 */
export function SeriesDialog({ mode, series, ...rest }: Common & { mode: 'create' | 'change'; series?: StandingSeries | undefined }) {
  const { branchId, role, staff, noChargeCancel, member, profileId, fresh, onConflict, onDone, onClose } = rest;
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const summary = useSummaryLines(member.form_of_address);
  const [types, setTypes] = useState<AppointmentType[]>([]);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>(() =>
    series && mode === 'change'
      ? series.slots.map((s) => ({ weekday: s.weekday, time: s.local_time, minutes: s.duration_minutes }))
      : [{ weekday: null, time: '', minutes: null }],
  );
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [booked, setBooked] = useState<Booked>('keep');
  const [rowsError, setRowsError] = useState(false);

  useEffect(() => {
    let live = true;
    void fetchAppointmentTypes(branchId, role).then((r) => {
      if (live && r.ok) setTypes(r.data);
    });
    return () => {
      live = false;
    };
  }, [branchId, role]);

  // A personal type always; couples only for a linked member (the server refuses it otherwise).
  const offered = types.filter((x) => x.enabled && (x.kind === 'trainer_session' || (x.kind === 'couples_session' && !!member.couple_id)));
  // Couples at zero, the member's own count first and then the partner's, is offered disabled with the reason (D410,
  // D472). Only the couples block applies here: a personal type stays open, and the server judges its count.
  const couplesBlock = new Map(
    memberTypeOptions(offered, member).flatMap((o) => (o.type.kind === 'couples_session' && o.block !== null ? [[o.type.id, o.block] as const] : [])),
  );
  const blockText = (b: TypeBlock) => (b === 'partner_no_couples_workouts' ? t('booking.partnerNoCouples') : t('member.couplesLeft', { n: 0 }));
  const reasonId = useId();
  const firstOpen = offered.find((x) => !couplesBlock.has(x.id))?.id ?? null;
  const chosenTypeId =
    mode === 'change' ? (series?.appointment_type_id ?? null) : typeId !== null && !couplesBlock.has(typeId) ? typeId : firstOpen;
  const chosenType = types.find((x) => x.id === chosenTypeId);
  const typeName = (x: AppointmentType) => (lang === 'he' ? x.name_he : (x.name_en ?? x.name_he));
  const defaultMinutes = clampMinutes(chosenType?.default_duration_minutes ?? 60);
  const minutesOf = (r: Row) => r.minutes ?? defaultMinutes;
  const patch = (i: number, p: Partial<Row>) => {
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)));
    setRowsError(false);
  };

  // The series as the page last read it: after a VERSION_CONFLICT a press waits for a read that brings a newer version.
  const { blocked, markConflict } = useConflictBlock(series?.version ?? 0);

  const { submit, pending, failure, reset } = useSubmit<CreateSeriesBody | ChangeSeriesBody, SeriesWriteResult>(async (body, m) => {
    const r =
      mode === 'change'
        ? await changeSeries(branchId, profileId, series!.id, body as ChangeSeriesBody, role, m)
        : await createSeries(branchId, profileId, body as CreateSeriesBody, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      if (mode === 'change') markConflict((body as ChangeSeriesBody).expected_version);
      onConflict();
    }
    return r;
  });

  // Someone else stopped the series (the page read it again): nothing is left to change.
  const gone = mode === 'change' && series?.state !== 'active';
  useEffect(() => {
    if (gone) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of `gone` matters
  }, [gone]);

  const trimmed = reason.trim();
  const complete = rows.length >= 1 && rows.every((r) => r.weekday !== null && r.time !== '');
  // A blocked press reads again, so the button stays on while the read the conflict asked for is out or has failed.
  const ready = !!chosenTypeId && (mode === 'create' || (!!series && (fresh || blocked)));

  const save = async () => {
    // The series read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    if (!ready || !chosenTypeId) return;
    if (!complete) {
      setRowsError(true);
      return;
    }
    if (needsReason(staff, mode === 'change' ? booked : null, noChargeCancel) && !trimmed) {
      setReasonMissing(true);
      reasonRef.current?.focus();
      return;
    }
    const slots = rows.map((r) => ({ weekday: r.weekday!, local_time: r.time, duration_minutes: minutesOf(r) }));
    const body: CreateSeriesBody | ChangeSeriesBody =
      mode === 'change'
        ? { expected_version: series!.version, slots, booked_future: booked, ...(trimmed ? { reason: trimmed } : {}) }
        : { member_id: member.id, appointment_type_id: chosenTypeId, slots, ...(trimmed ? { reason: trimmed } : {}) };
    const r = await submit(body);
    if (r?.ok) onDone(summary(r.data, 'save'));
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t(mode === 'change' ? 'standing.edit' : 'standing.addTitle')}
      onClose={close}
      closeDisabled={pending}
      size="wide"
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" busy={pending} disabled={!ready} onClick={() => void save()}>
            {t('standing.save')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        <p className="appt-lead">{member.display_name}</p>

        <div className="book-group">
          <p className="book-label">{t('standing.type')}</p>
          {mode === 'change' ? (
            <p data-testid="series-type-fixed">{chosenType ? typeName(chosenType) : ''}</p>
          ) : (
            <>
              <div className="chip-row">
                {offered.map((x) => {
                  const blocked = couplesBlock.has(x.id);
                  return (
                    <button
                      key={x.id}
                      type="button"
                      className="chip"
                      aria-pressed={x.id === chosenTypeId}
                      disabled={blocked}
                      aria-describedby={blocked ? `${reasonId}-${x.id}` : undefined}
                      onClick={() => setTypeId(x.id)}
                    >
                      {typeName(x)}
                    </button>
                  );
                })}
              </div>
              {offered.map((x) => {
                const b = couplesBlock.get(x.id);
                return b ? (
                  <p key={x.id} id={`${reasonId}-${x.id}`} className="book-meta">
                    {blockText(b)}
                  </p>
                ) : null;
              })}
            </>
          )}
        </div>

        <p className="book-label">{t('standing.slots')}</p>
        {rows.map((r, i) => (
          <fieldset key={i} className="book-group series-slot" data-testid={`slot-${i}`}>
            <legend>
              {t('standing.slotTitle', { n: i + 1 })}
              <RequiredMark />
            </legend>
            <div className="chip-row">
              {WEEKDAYS.map((d) => (
                <button key={d} type="button" className="chip" aria-pressed={r.weekday === d} onClick={() => patch(i, { weekday: d })}>
                  {t(`appointments.weekdayShort.${d}` as StringKey)}
                </button>
              ))}
            </div>
            <div className="series-when">
              <select className="field-input" aria-label={t('standing.slotTitle', { n: i + 1 })} value={r.time} onChange={(e) => patch(i, { time: e.target.value })}>
                <option value="">—</option>
                {TIMES.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
              <div className="length-row series-length">
                <button type="button" className="chip length-step" aria-label={t('standing.minutesLess')} disabled={minutesOf(r) <= MIN_MINUTES} onClick={() => patch(i, { minutes: clampMinutes(minutesOf(r) - STEP_MINUTES) })}>
                  <span aria-hidden="true">−</span>
                </button>
                <span className="length-value" aria-label={t('standing.minutes')}>
                  {t('standing.slotMinutes', { n: minutesOf(r) })}
                </span>
                <button type="button" className="chip length-step" aria-label={t('standing.minutesMore')} disabled={minutesOf(r) >= MAX_MINUTES} onClick={() => patch(i, { minutes: clampMinutes(minutesOf(r) + STEP_MINUTES) })}>
                  <span aria-hidden="true">+</span>
                </button>
              </div>
            </div>
            {rows.length > 1 ? (
              <Button variant="quiet" onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>
                {t('standing.removeSlot')}
              </Button>
            ) : null}
          </fieldset>
        ))}
        {rowsError && !complete ? <p className="field-error">{t('standing.rowsIncomplete')}</p> : null}
        <Button disabled={rows.length >= MAX_SLOTS} onClick={() => setRows((rs) => [...rs, { weekday: null, time: '', minutes: null }])}>
          {t('standing.addSlot')}
        </Button>

        {mode === 'change' ? <BookedChoice value={booked} onChange={setBooked} disabled={pending} /> : null}
        <ReasonField
          always={staff.managesAvailability}
          required={needsReason(staff, mode === 'change' ? booked : null, noChargeCancel)}
          value={reason}
          onChange={(v) => {
            setReason(v);
            if (v.trim()) setReasonMissing(false);
          }}
          missing={reasonMissing}
          fieldRef={reasonRef}
        />
      </div>
    </Dialog>
  );
}

/**
 * Stop a series (phone `StopSeriesSheet`, D188, D191): booked future sessions stay unless "cancel them" is chosen; a
 * manager gives a reason. The press is the confirmation. Mount it only while it is open.
 */
export function StopSeriesDialog({ series, ...rest }: Common & { series: StandingSeries }) {
  const { branchId, role, staff, noChargeCancel, member, profileId, fresh, onConflict, onDone, onClose } = rest;
  const { t } = useLocale();
  const failureText = useFailureText();
  const summary = useSummaryLines(member.form_of_address);
  const [booked, setBooked] = useState<Booked>('keep');
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const { blocked, markConflict } = useConflictBlock(series.version);

  const { submit, pending, failure, reset } = useSubmit<StopSeriesBody, SeriesWriteResult>(async (body, m) => {
    const r = await stopSeries(branchId, profileId, series.id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
      markConflict(body.expected_version);
      onConflict();
    }
    return r;
  });

  // Someone else stopped the series (the page read it again): nothing is left to stop.
  const gone = series.state !== 'active';
  useEffect(() => {
    if (gone) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of `gone` matters
  }, [gone]);

  const trimmed = reason.trim();
  const confirm = async () => {
    // The series read the conflict asked for has not supplied a newer version: read again instead of sending the old one.
    if (blocked) {
      onConflict();
      return;
    }
    if (!fresh) return;
    if (needsReason(staff, booked, noChargeCancel) && !trimmed) {
      setReasonMissing(true);
      reasonRef.current?.focus();
      return;
    }
    const r = await submit({ expected_version: series.version, booked_future: booked, ...(trimmed ? { reason: trimmed } : {}) });
    if (r?.ok) onDone(summary(r.data, 'stop'));
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t('standing.stopTitle')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={pending} disabled={!fresh && !blocked} onClick={() => void confirm()}>
            {t('standing.stopConfirm')}
          </Button>
        </>
      }
    >
      <div className="book-form">
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        <p className="appt-lead">{member.display_name}</p>
        <BookedChoice value={booked} onChange={setBooked} disabled={pending} />
        <ReasonField
          always={staff.managesAvailability}
          required={needsReason(staff, booked, noChargeCancel)}
          value={reason}
          onChange={(v) => {
            setReason(v);
            if (v.trim()) setReasonMissing(false);
          }}
          missing={reasonMissing}
          fieldRef={reasonRef}
        />
      </div>
    </Dialog>
  );
}
