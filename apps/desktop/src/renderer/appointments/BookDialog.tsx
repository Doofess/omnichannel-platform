import { useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, AppointmentType, BookBody, Member, OverlapConflict, Provider } from '@omni/api-contract';
import { formatTime, localDate, type PlainDate } from '@omni/client-core';
import type { StaffRole } from '../app/actingRole';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useFeedback } from '../ui/FeedbackDialog';
import { useSubmit } from '../app/useSubmit';
import { fetchMyCard, fetchProviders } from '../calendar/api';
import { useDateText } from '../calendar/dates';
import { slotInstant } from '../calendar/slot';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Spinner } from '../ui/Spinner';
import { ConsultantDialog } from './ConsultantDialog';
import { MemberSearch } from './MemberSearch';
import { OtherConsultantDialog } from './OtherConsultantDialog';
import { OverlapDialog } from './OverlapDialog';
import { OverrideDialog } from './OverrideDialog';
import { TimePicker } from './TimePicker';
import { book, fetchAppointmentTypes } from './api';
import './appointments.css';

export type BookInitial = { date: PlainDate; minutes?: number; providerId?: string };

// The slot was taken, or is no longer offered (Review Focus 3 of the phone): clear only the chosen time and read the week again.
const SLOT_GONE = new Set(['SLOT_UNAVAILABLE', 'OUTSIDE_AVAILABILITY', 'PROVIDER_UNAVAILABLE']);
// A manager may book these without taking a workout from the package. The server honours credit_override for these
// two only: an expired package blocks new bookings for everyone (D115, D138).
const FUNDING = new Set(['NO_CREDIT', 'PARTNER_NO_CREDIT']);
const OVERLAP = 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED';
const OTHER_CONSULTANT = 'CONSULTANT_CONFIRMATION_REQUIRED';

/** The types a role may book (D100, D103; plan 21 ruling 3). A receptionist books consultant meetings only, never couples. */
export function typesForRole(types: readonly AppointmentType[], role: StaffRole): AppointmentType[] {
  const kinds: string[] =
    role === 'trainer'
      ? ['trainer_session', 'couples_session']
      : role === 'receptionist'
        ? ['consultant_meeting']
        : ['trainer_session', 'couples_session', 'consultant_meeting'];
  return types.filter((x) => x.enabled && kinds.includes(x.kind));
}

const hasProfile = (p: Provider, kind: 'trainer' | 'consultant') => p.provider_profiles.some((x) => x.enabled && x.kind === kind);

type Step = 'form' | 'overlap' | 'override' | 'other';
// What was added to the body after a first answer. It belongs to one body only, so it carries that body's key.
type Extras = { key: string; overlap?: string | undefined; reason?: string | undefined; other?: true | undefined };

/**
 * Book an appointment for a member (D100-D104): member, type, provider and time, then confirm. It opens blank from the
 * "New appointment" button, or on a day, time and provider when an empty calendar time was chosen. Mount it while it is
 * open; closing unmounts it, and so does the session ending.
 */
export function BookDialog(props: {
  open: boolean;
  branchId: string;
  role: StaffRole;
  ownStaffId: string | undefined;
  initial?: BookInitial | undefined;
  /** The member is already chosen (the member page's Book button). */
  member?: Member | undefined;
  onBooked: (appt: Appointment) => void;
  onClose: () => void;
}) {
  const { open, ...rest } = props;
  return open ? <BookForm {...rest} /> : null;
}

function BookForm({
  branchId,
  role,
  ownStaffId: ownStaffParam,
  initial,
  member: presetMember,
  onBooked,
  onClose,
}: {
  branchId: string;
  role: StaffRole;
  ownStaffId: string | undefined;
  initial?: BookInitial | undefined;
  member?: Member | undefined;
  onBooked: (appt: Appointment) => void;
  onClose: () => void;
}) {
  const { t, tAbout, lang } = useLocale();
  const { success } = useFeedback();
  const dates = useDateText();
  const failureText = useFailureText();
  const locked = role === 'trainer';

  // Nothing is sent on from this dialog once it has unmounted (Review Focus 5): every resend starts from a press, and
  // this guard also stops an answer that arrives late from opening another step or reporting a booking.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // ---- what the dialog offers
  const [types, setTypes] = useState<AppointmentType[] | null>(null);
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [card, setCard] = useState<{ staff_id: string; display_name: string } | null>(null);
  const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
  useEffect(() => {
    let live = true;
    const done = (f: Failure | null) => live && f && setLoadFailure(f);
    void fetchAppointmentTypes(branchId, role).then((r) => {
      done(failureOf(r));
      if (live && r.ok) setTypes(r.data);
    });
    if (locked) {
      // A trainer books only for themselves: their own card gives the provider's name (and the id when `me` lacked it).
      void fetchMyCard(branchId, role).then((r) => {
        done(failureOf(r));
        if (live && r.ok) setCard({ staff_id: r.data.staff_id, display_name: r.data.display_name });
      });
    } else {
      void fetchProviders(branchId, role).then((r) => {
        done(failureOf(r));
        if (live && r.ok) setProviders(r.data);
      });
    }
    return () => {
      live = false;
    };
  }, [branchId, role, locked]);
  const ownStaffId = ownStaffParam ?? card?.staff_id ?? null;

  // ---- type
  const typeList = useMemo(() => typesForRole(types ?? [], role), [types, role]);
  const typeName = (x: AppointmentType) => (lang === 'he' ? x.name_he : (x.name_en ?? x.name_he));
  const [pickedType, setPickedType] = useState<string | null>(null);
  // An empty time of a consultant's column starts a consultant meeting.
  const initialProvider = providers?.find((p) => p.id === initial?.providerId);
  const preferred =
    initialProvider && !hasProfile(initialProvider, 'trainer') && hasProfile(initialProvider, 'consultant')
      ? typeList.find((x) => x.kind === 'consultant_meeting')
      : undefined;
  const type = typeList.find((x) => x.id === pickedType) ?? preferred ?? typeList[0] ?? null;
  const counselling = type?.kind === 'consultant_meeting';
  const couples = type?.kind === 'couples_session';

  // ---- provider: those who can take this kind of type; a trainer is locked to themselves
  const wantedKind = counselling ? 'consultant' : 'trainer';
  const candidates = useMemo(
    () => (locked ? [] : (providers ?? []).filter((p) => hasProfile(p, wantedKind))),
    [locked, providers, wantedKind],
  );
  const [pickedProvider, setPickedProvider] = useState<string | null>(initial?.providerId ?? null);
  const [pickedMember, setPickedMember] = useState<Member | null>(presetMember ?? null);
  const listed = (id: string | null | undefined) => id != null && candidates.some((p) => p.id === id);
  // A counselling meeting goes to the member's assigned consultant, unless a provider was named (plan 21, ruling 6).
  const memberConsultant = counselling ? (pickedMember?.assigned_consultant?.staff_id ?? null) : null;
  const providerId = locked
    ? ownStaffId
    : listed(pickedProvider)
      ? pickedProvider
      : listed(memberConsultant)
        ? memberConsultant
        : listed(ownStaffId) && role !== 'manager' && role !== 'receptionist'
          ? ownStaffId
          : (candidates[0]?.id ?? null);
  const providerName = (locked ? card?.display_name : candidates.find((p) => p.id === providerId)?.display_name) ?? '';

  // ---- member: a trainer session takes that trainer's trainees, a couples session a linked trainee of theirs
  const fits = (m: Member): boolean =>
    couples
      ? m.couple_id != null && m.assigned_trainer?.staff_id === providerId
      : type?.kind === 'trainer_session'
        ? m.assigned_trainer?.staff_id === providerId
        : true;
  const member = pickedMember && fits(pickedMember) ? pickedMember : null;
  const dropped = pickedMember && !member ? pickedMember : null;

  // ---- time
  const [time, setTime] = useState<string | null>(initial?.minutes !== undefined ? slotInstant(initial.date, initial.minutes) : null);
  const [anchor, setAnchor] = useState<PlainDate | undefined>(initial?.date);
  const [timeFree, setTimeFree] = useState<boolean | null>(null);
  const [pickerKey, setPickerKey] = useState(0);

  // ---- the member's sessions left for the chosen kind: null where the viewer may not see that figure
  const kindCredit = member ? (counselling ? member.counselling_credit : couples ? member.couples_credit : type?.kind === 'trainer_session' ? member.credit : null) : null;
  const leftText = kindCredit
    ? counselling
      ? t('member.counsellingLeft', { n: kindCredit.available })
      : couples
        ? t('member.couplesLeft', { n: kindCredit.available })
        : t('appointments.workoutsLeft', { n: kindCredit.available })
    : null;
  const atZero = kindCredit !== null && kindCredit.available === 0;
  const needsConsultant = counselling && member !== null && member.assigned_consultant === null;
  const [consultantOpen, setConsultantOpen] = useState(false);

  // ---- submit
  const [step, setStep] = useState<Step>('form');
  const [otherAssigned, setOtherAssigned] = useState<string | null>(null);
  const [overlap, setOverlap] = useState<{ conflicts: OverlapConflict[]; token: string } | null>(null);
  const [extras, setExtras] = useState<Extras | null>(null);
  const [offerOverride, setOfferOverride] = useState(false);

  const base: BookBody | null =
    member && providerId && type && time && timeFree !== false
      ? { member_id: member.id, provider_staff_id: providerId, appointment_type_id: type.id, starts_at: time }
      : null;
  const baseKey = JSON.stringify(base);
  const active = extras && extras.key === baseKey ? extras : null;
  const withExtras = (ex: Extras | null): BookBody => ({
    ...base!,
    ...(ex?.overlap ? { overlap_confirmation: ex.overlap } : {}),
    ...(ex?.reason ? { credit_override: { reason: ex.reason } } : {}),
    ...(ex?.other ? { other_consultant_confirmed: true as const } : {}),
  });

  const { submit, pending, failure, reset } = useSubmit<BookBody, Appointment>(async (body, m) => {
    const r = await book(branchId, body, role, m);
    if (!alive.current || r.ok || !('problem' in r)) return r;
    const p = r.problem;
    if (SLOT_GONE.has(p.code)) {
      if (time) setAnchor(localDate(time));
      setTime(null);
      setPickerKey((n) => n + 1);
      setStep('form');
      setOverlap(null);
      setOfferOverride(false);
    } else if (p.code === OVERLAP && p.overlapConfirmation) {
      setOverlap({ conflicts: (p.conflicts ?? []) as OverlapConflict[], token: p.overlapConfirmation });
      setStep('overlap');
    } else if (p.code === OTHER_CONSULTANT) {
      setOtherAssigned(p.assignedConsultant?.display_name ?? null);
      setStep('other');
    } else if (FUNDING.has(p.code) && role === 'manager') {
      setOfferOverride(true);
      setStep((s) => (s === 'overlap' ? 'form' : s));
    }
    return r;
  });

  const run = async (ex: Extras | null) => {
    if (!base || !alive.current) return;
    const r = await submit(withExtras(ex));
    if (r?.ok && alive.current) onBooked(r.data);
  };

  // A counselling meeting spends a counselling session: its funding refusals say so (plan 21), never "workout".
  const codeText = (code: string): string => {
    if (counselling && code === 'NO_CREDIT') return t('booking.noCounselling');
    if (counselling && code === 'PACKAGE_EXPIRED') return t('booking.counsellingExpired');
    return failureText({ kind: 'problem', code, problem: { status: 409, code, fieldErrors: [] } });
  };
  const shown = failure && !(failure.kind === 'problem' && (failure.code === OVERLAP || failure.code === OTHER_CONSULTANT)) ? failure : null;
  const banner = shown ? <Banner tone="danger">{shown.kind === 'problem' ? codeText(shown.code) : failureText(shown)}</Banner> : null;

  const closeAll = () => {
    reset();
    setStep('form');
    setOverlap(null);
    setExtras(null);
    setOfferOverride(false);
    setOtherAssigned(null);
  };

  const names = member && couples && member.partner ? `${member.display_name} + ${member.partner.display_name}` : (member?.display_name ?? '');
  const summary =
    member && type && time
      ? t('appointments.bookSummaryStaff', {
          type: typeName(type),
          name: names,
          trainer: providerName,
          day: dates.day(localDate(time)),
          time: `⁦${formatTime(time)}⁩`,
        })
      : '';
  const loading = types === null || (locked ? ownStaffId === null : providers === null);

  return (
    <>
      <Dialog
        open
        size="wide"
        title={t('appointments.bookTitle')}
        onClose={onClose}
        closeDisabled={pending}
        actions={
          <>
            <Button variant="quiet" onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" busy={pending} disabled={base === null} onClick={() => void run(active)}>
              {t('appointments.bookConfirm')}
            </Button>
          </>
        }
      >
        <div className="book-form">
          {loadFailure ? <Banner tone="danger">{failureText(loadFailure)}</Banner> : null}
          {step === 'form' ? banner : null}
          {loading && !loadFailure ? <Spinner /> : null}

          {typeList.length > 1 ? (
            <fieldset className="book-group">
              <legend>{t('appointments.chooseType')}</legend>
              <div className="chip-row">
                {typeList.map((x) => (
                  <button key={x.id} type="button" className="chip" data-type={x.id} aria-pressed={x.id === type?.id} onClick={() => setPickedType(x.id)}>
                    {typeName(x)}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : type ? (
            <p className="book-meta">{typeName(type)}</p>
          ) : null}

          {locked ? (
            providerName ? <p className="book-meta">{providerName}</p> : null
          ) : candidates.length > 0 ? (
            <fieldset className="book-group">
              <legend>{t('appointments.providerPicker')}</legend>
              <div className="chip-row">
                {candidates.map((p) => (
                  <button key={p.id} type="button" className="chip" data-provider={p.id} aria-pressed={p.id === providerId} onClick={() => setPickedProvider(p.id)}>
                    {p.display_name}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}

          <div className="book-group">
            {dropped ? (
              <p className="appt-note" role="status">
                {tAbout(dropped.form_of_address, couples && dropped.couple_id == null ? 'booking.memberNotCouple' : 'booking.memberNotTrainee', {
                  name: dropped.display_name,
                })}
              </p>
            ) : null}
            <MemberSearch
              branchId={branchId}
              role={role}
              value={member}
              onChange={setPickedMember}
            />
            {member ? <bdi className="book-meta" dir="ltr">{member.phone_e164}</bdi> : null}
            {leftText ? <p className="book-meta">{leftText}</p> : null}
          </div>

          {needsConsultant ? (
            <div className="book-group">
              <Banner tone="info">{codeText('CONSULTANT_REQUIRED')}</Banner>
              <div>
                <Button onClick={() => setConsultantOpen(true)}>{t('booking.chooseConsultant')}</Button>
              </div>
            </div>
          ) : null}
          {member && atZero && role !== 'manager' && !offerOverride ? <Banner tone="info">{codeText('NO_CREDIT')}</Banner> : null}

          {type && providerId ? (
            <TimePicker
              key={pickerKey}
              branchId={branchId}
              role={role}
              providerId={providerId}
              typeId={type.id}
              durationMinutes={type.default_duration_minutes}
              value={time}
              onChange={setTime}
              onValueFree={setTimeFree}
              {...(anchor ? { initialDate: anchor } : {})}
            />
          ) : null}

          {summary ? <p className="book-summary">{summary}</p> : null}
          {role === 'manager' && (offerOverride || atZero) ? (
            <div>
              <Button
                onClick={() => {
                  reset();
                  setStep('override');
                }}
              >
                {t(counselling ? 'appointments.overrideOfferCounselling' : 'appointments.overrideOffer')}
              </Button>
            </div>
          ) : null}
        </div>
      </Dialog>

      {step === 'overlap' && overlap ? (
        <OverlapDialog
          open
          conflicts={overlap.conflicts}
          pending={pending}
          banner={banner}
          onClose={closeAll}
          onConfirm={() => {
            const ex: Extras = { key: baseKey, overlap: overlap.token, reason: active?.reason, other: active?.other };
            setExtras(ex);
            void run(ex);
          }}
        />
      ) : null}
      {step === 'other' && member ? (
        <OtherConsultantDialog
          open
          member={member.display_name}
          assigned={otherAssigned || member.assigned_consultant?.display_name || ''}
          chosen={providerName}
          pending={pending}
          banner={banner}
          onClose={closeAll}
          onConfirm={() => {
            const ex: Extras = { key: baseKey, overlap: active?.overlap, reason: active?.reason, other: true };
            setExtras(ex);
            void run(ex);
          }}
        />
      ) : null}
      {step === 'override' ? (
        <OverrideDialog
          open
          counselling={counselling}
          pending={pending}
          banner={banner}
          onClose={() => {
            // Back to the form without the override; a reason typed there is not kept.
            reset();
            setExtras((e) => (e ? { ...e, reason: undefined } : e));
            setStep('form');
          }}
          onConfirm={(reason) => {
            const ex: Extras = { key: baseKey, overlap: active?.overlap, reason, other: active?.other };
            setExtras(ex);
            void run(ex);
          }}
        />
      ) : null}
      {member && needsConsultant && consultantOpen ? (
        <ConsultantDialog
          open
          branchId={branchId}
          role={role}
          member={member}
          providers={providers ?? []}
          onClose={() => setConsultantOpen(false)}
          onDone={(updated) => {
            setConsultantOpen(false);
            success(t('feedback.consultantChanged', { name: updated.assigned_consultant?.display_name ?? '' }));
            // The picked member is a copy: take the assignment (and version) the dialog just wrote.
            setPickedMember(updated);
          }}
        />
      ) : null}
    </>
  );
}
