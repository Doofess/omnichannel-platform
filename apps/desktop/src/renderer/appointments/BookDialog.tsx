import { useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, AppointmentType, BookBody, Member, OverlapConflict, Provider } from '@omni/api-contract';
import { formatPhone, formatTime, localDate, type PlainDate } from '@omni/client-core';
import type { StaffPowers } from '@omni/client-core/staff';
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
import { ChoiceSelect, type Choice } from './ChoiceSelect';
import { memberTypeOptions, noCreditCode, preselectedType, sortTypes, staffForType, startChoice, TOUR_TYPE_ID, type TypeBlock } from './choices';
import { ConsultantDialog } from './ConsultantDialog';
import { MemberSearch } from './MemberSearch';
import { OtherConsultantDialog } from './OtherConsultantDialog';
import { OverlapDialog } from './OverlapDialog';
import { TimePicker } from './TimePicker';
import { book, fetchAppointmentTypes } from './api';
import './appointments.css';

export type BookInitial = { date: PlainDate; minutes?: number; providerId?: string };

// The slot was taken, or is no longer offered (Review Focus 3 of the phone): clear only the chosen time and read the week again.
const SLOT_GONE = new Set(['SLOT_UNAVAILABLE', 'OUTSIDE_AVAILABILITY', 'PROVIDER_UNAVAILABLE']);
const OVERLAP = 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED';
const OTHER_CONSULTANT = 'CONSULTANT_CONFIRMATION_REQUIRED';

/** The types a role may book (D100, D103; plan 21 ruling 3). A receptionist books consultant meetings only, never couples. */
export function typesForRole(types: readonly AppointmentType[], role: StaffRole, powers: StaffPowers): AppointmentType[] {
  // A trainer books workouts and a consultant every kind (relational, as the server's entitled()); the rest follow their permissions (D335).
  const kinds: string[] =
    role === 'trainer'
      ? ['trainer_session', 'couples_session']
      : role === 'consultant'
        ? ['trainer_session', 'couples_session', 'consultant_meeting']
        : [
            ...(powers.manageWorkouts ? ['trainer_session', 'couples_session'] : []),
            ...(powers.manageConsultantMeetings ? ['consultant_meeting'] : []),
          ];
  return types.filter((x) => x.enabled && kinds.includes(x.kind));
}

type Step = 'form' | 'overlap' | 'other';
// What was added to the body after a first answer. It belongs to one body only, so it carries that body's key.
type Extras = { key: string; overlap?: string | undefined; other?: true | undefined };

/**
 * Book an appointment for a member (D100-D104): member, type, provider and time, then confirm. It opens blank from the
 * "New appointment" button, or on a day, time and provider when an empty calendar time was chosen. Mount it while it is
 * open; closing unmounts it, and so does the session ending.
 */
export type BookDialogProps = {
  open: boolean;
  branchId: string;
  role: StaffRole;
  /** The acting role's staff powers (D335): which appointment kinds it may book. */
  staff: StaffPowers;
  ownStaffId: string | undefined;
  initial?: BookInitial | undefined;
  /** The member is already chosen (the member page's Book button). */
  member?: Member | undefined;
  /** A type id to start on (D449). */
  initialTypeId?: string | undefined;
  /** The type field ends with a Tour entry for a role that may book tours (D450). */
  tourOffered: boolean;
  /** Tour was chosen: the owner swaps this dialog for the tour dialog on the day the form had reached. */
  onTour: (date: PlainDate | undefined) => void;
  /** The appointment types this form read, for the owner's tour form (so it need not read them again). */
  onTypesLoaded?: ((types: AppointmentType[]) => void) | undefined;
  onBooked: (appt: Appointment) => void;
  onClose: () => void;
};

export function BookDialog(props: BookDialogProps) {
  const { open, ...rest } = props;
  return open ? <BookForm {...rest} /> : null;
}

function BookForm({
  branchId,
  role,
  staff,
  ownStaffId: ownStaffParam,
  initial,
  member: presetMember,
  initialTypeId,
  tourOffered,
  onTour,
  onTypesLoaded,
  onBooked,
  onClose,
}: Omit<BookDialogProps, 'open'>) {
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
      if (live && r.ok) {
        setTypes(r.data);
        onTypesLoaded?.(r.data);
      }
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
  const typeList = useMemo(() => sortTypes(typesForRole(types ?? [], role, staff)), [types, role, staff.manageWorkouts, staff.manageConsultantMeetings]);
  const typeName = (x: AppointmentType) => (lang === 'he' ? x.name_he : (x.name_en ?? x.name_he));
  // A trainer's staff list is themselves alone: their own card stands in for the provider list.
  const people = useMemo<Provider[]>(
    () =>
      locked
        ? ownStaffId
          ? [{ id: ownStaffId, display_name: card?.display_name ?? '', provider_profiles: [{ id: 'own', branch_id: branchId, kind: 'trainer', enabled: true }] } as unknown as Provider]
          : []
        : (providers ?? []),
    [locked, ownStaffId, card, providers, branchId],
  );
  const [pickedMember, setPickedMember] = useState<Member | null>(presetMember ?? null);

  // The start state (D449) is worked out once, when the lists have loaded; after that only picks change it.
  const ready = types !== null && (locked ? ownStaffId !== null : providers !== null);
  const [choice, setChoice] = useState<{ typeId: string | null; providerId: string | null } | null>(null);
  if (ready && choice === null) {
    const start = startChoice({ types: typeList, providers: people, role, ownStaffId, initialProviderId: initial?.providerId, member: presetMember, typeId: initialTypeId });
    // A trainer's type follows the member (D472): the preset member's preselection, or none until one is picked.
    setChoice(
      locked
        ? { providerId: start.providerId, typeId: presetMember ? (preselectedType(memberTypeOptions(typeList, presetMember))?.id ?? null) : null }
        : start,
    );
  }
  const type = typeList.find((x) => x.id === choice?.typeId) ?? null;
  const counselling = type?.kind === 'consultant_meeting';
  const couples = type?.kind === 'couples_session';

  // ---- provider: those who give this type; a trainer is locked to themselves; a lone candidate is chosen alone
  const candidates = useMemo(() => (locked ? [] : staffForType(type, providers ?? [])), [locked, type, providers]);
  const providerId: string | null = locked
    ? ownStaffId
    : candidates.some((p) => p.id === choice?.providerId)
      ? (choice?.providerId ?? null)
      : candidates.length === 1
        ? candidates[0]!.id
        : null;
  const providerName = (locked ? card?.display_name : candidates.find((p) => p.id === providerId)?.display_name) ?? '';
  const chosen = type !== null && providerId !== null;

  // ---- member: a trainer session takes that trainer's trainees, a couples session a linked trainee of theirs
  const fits = (m: Member): boolean =>
    couples
      ? m.couple_id != null && m.assigned_trainer?.staff_id === providerId
      : type?.kind === 'trainer_session'
        ? m.assigned_trainer?.staff_id === providerId
        : true;
  const member = locked ? pickedMember : pickedMember && fits(pickedMember) ? pickedMember : null;
  const dropped = locked ? null : pickedMember && !member ? pickedMember : null;

  // ---- time
  const [time, setTime] = useState<string | null>(initial?.minutes !== undefined ? slotInstant(initial.date, initial.minutes) : null);
  const [anchor, setAnchor] = useState<PlainDate | undefined>(initial?.date);
  const [timeFree, setTimeFree] = useState<boolean | null>(null);
  const [pickerKey, setPickerKey] = useState(0);

  // A changed type or staff member never keeps the time chosen for the old one.
  const dropTime = () => {
    setTime(null);
    setTimeFree(null);
    setPickerKey((n) => n + 1);
  };
  const pickType = (id: string) => {
    if (id === TOUR_TYPE_ID) {
      onTour(time ? localDate(time) : anchor);
      return;
    }
    if (id === type?.id) return;
    if (couplesBlocked.has(id)) return;
    const next = typeList.find((x) => x.id === id) ?? null;
    // The staff member stays when they also give the new type; otherwise only a lone candidate is chosen.
    const keep = !locked && next && providerId !== null && staffForType(next, providers ?? []).some((p) => p.id === providerId) ? providerId : null;
    setChoice({ typeId: id, providerId: keep });
    // The first pick keeps a time that was opened with the form (an empty calendar time); changing a pick drops it.
    if (type !== null) dropTime();
  };
  // A trainer picks the member first; the type step, the preselection and the time follow from that member.
  const blockNote = (b: TypeBlock): string =>
    b === 'no_workouts' ? t('appointments.workoutsLeft', { n: 0 }) : b === 'no_couples_workouts' ? t('member.couplesLeft', { n: 0 }) : t('booking.partnerNoCouples');
  // Other staff: once the member is known, the couples type is greyed when they cannot take it (D410, D472).
  const couplesBlocked = useMemo(() => {
    const m = new Map<string, TypeBlock>();
    if (!locked && member)
      for (const o of memberTypeOptions(typeList, member)) if (o.type.kind === 'couples_session' && o.block) m.set(o.type.id, o.block);
    return m;
  }, [locked, member, typeList]);
  const memberOptions = useMemo(() => (locked && member ? memberTypeOptions(typeList, member) : []), [locked, member, typeList]);
  const pickMemberFirst = (m: Member) => {
    const first = pickedMember === null;
    setPickedMember(m);
    setChoice({ typeId: preselectedType(memberTypeOptions(typeList, m))?.id ?? null, providerId: choice?.providerId ?? null });
    // A time opened with the form (an empty calendar time) survives the first pick; a changed member never keeps one.
    if (!first) dropTime();
  };
  const pickStaff = (id: string) => {
    if (id === providerId) return;
    setChoice({ typeId: type?.id ?? null, providerId: id });
    if (providerId !== null) dropTime();
  };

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

  const base: BookBody | null =
    member && providerId && type && time && timeFree !== false
      ? { member_id: member.id, provider_staff_id: providerId, appointment_type_id: type.id, starts_at: time }
      : null;
  const baseKey = JSON.stringify(base);
  const active = extras && extras.key === baseKey ? extras : null;
  const withExtras = (ex: Extras | null): BookBody => ({
    ...base!,
    ...(ex?.overlap ? { overlap_confirmation: ex.overlap } : {}),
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
    } else if (p.code === OVERLAP && p.overlapConfirmation) {
      setOverlap({ conflicts: (p.conflicts ?? []) as OverlapConflict[], token: p.overlapConfirmation });
      setStep('overlap');
    } else if (p.code === OTHER_CONSULTANT) {
      setOtherAssigned(p.assignedConsultant?.display_name ?? null);
      setStep('other');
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
  const loading = !ready;
  const typeEntries: Choice[] = locked
    ? memberOptions.map((o) => ({ id: o.type.id, text: typeName(o.type), ...(o.block ? { disabled: true, note: blockNote(o.block) } : {}) }))
    : [...typeList.map((x) => ({ id: x.id, text: typeName(x), ...(couplesBlocked.has(x.id) ? { disabled: true, note: blockNote(couplesBlocked.get(x.id)!) } : {}) })), ...(tourOffered ? [{ id: TOUR_TYPE_ID, text: t('tours.label') }] : [])];
  const noTypeUsable = locked && member !== null && memberOptions.length > 0 && memberOptions.every((o) => o.block !== null);
  // Other staff: a couples search greys a member who cannot be booked for couples, with the reason (D410, D472).
  const reasonFor = (m: Member): string | null => {
    if (!m.active || !m.bookable) return t('appointments.memberInactive');
    if (!couples) return null;
    if (m.couple_id == null) return tAbout(m.form_of_address, 'couples.notLinked');
    if (m.couples_credit?.available === 0) return t('member.couplesLeft', { n: 0 });
    if (m.partner?.couples_available === 0) return t('booking.partnerNoCouples');
    return null;
  };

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

          {locked ? (
            <>
              {providerName ? <p className="book-meta">{providerName}</p> : null}
              {ownStaffId !== null ? (
                <div className="book-group">
                  <MemberSearch
                    required
                    branchId={branchId}
                    role={role}
                    value={member}
                    onChange={pickMemberFirst}
                    trainerId={ownStaffId}
                    withWorkouts
                    listWhenEmpty
                    emptyHint={t('booking.onlyWithWorkouts')}
                    autoFocus={member === null}
                  />
                  {member ? <bdi className="book-meta" dir="ltr">{formatPhone(member.phone_e164)}</bdi> : null}
                  {leftText ? <p className="book-meta">{leftText}</p> : null}
                </div>
              ) : null}
              {noTypeUsable ? <Banner tone="info">{codeText(noCreditCode(member.credit))}</Banner> : null}
              {typeEntries.length > 1 ? (
                <ChoiceSelect required label={t('appointments.typeLabel')} testId="book-type" value={type?.id ?? ''} options={typeEntries} onPick={pickType} />
              ) : type ? (
                <p className="book-meta">{typeName(type)}</p>
              ) : null}
            </>
          ) : typeEntries.length > 1 ? (
            <ChoiceSelect required label={t('appointments.typeLabel')} testId="book-type" value={type?.id ?? ''} options={typeEntries} onPick={pickType} />
          ) : type ? (
            <p className="book-meta">{typeName(type)}</p>
          ) : null}

          {locked ? null : type !== null && candidates.length === 1 ? (
            <p className="book-meta">{candidates[0]!.display_name}</p>
          ) : ready ? (
            <ChoiceSelect
              required
              label={t('appointments.staffLabel')}
              testId="book-staff"
              value={providerId ?? ''}
              options={candidates.map((p) => ({ id: p.id, text: p.display_name }))}
              onPick={pickStaff}
              disabled={type === null || candidates.length === 0}
            />
          ) : null}

          {!locked && !chosen && pickedMember ? <p className="book-meta">{pickedMember.display_name}</p> : null}

          {chosen ? (
          <>
          {locked ? null : <div className="book-group">
            {dropped ? (
              <p className="appt-note" role="status">
                {tAbout(dropped.form_of_address, couples && dropped.couple_id == null ? 'booking.memberNotCouple' : 'booking.memberNotTrainee', {
                  name: dropped.display_name,
                })}
              </p>
            ) : null}
            <MemberSearch
              required
              branchId={branchId}
              role={role}
              value={member}
              onChange={setPickedMember}
              disabledReason={reasonFor}
            />
            {member ? <bdi className="book-meta" dir="ltr">{formatPhone(member.phone_e164)}</bdi> : null}
            {leftText ? <p className="book-meta">{leftText}</p> : null}
          </div>}

          {needsConsultant ? (
            <div className="book-group">
              <Banner tone="info">{codeText('CONSULTANT_REQUIRED')}</Banner>
              <div>
                <Button onClick={() => setConsultantOpen(true)}>{t('booking.chooseConsultant')}</Button>
              </div>
            </div>
          ) : null}
          {member && atZero ? <Banner tone="info">{codeText('NO_CREDIT')}</Banner> : null}

          {type && providerId ? (
            <TimePicker
              required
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
          </>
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
            const ex: Extras = { key: baseKey, overlap: overlap.token, other: active?.other };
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
            const ex: Extras = { key: baseKey, overlap: active?.overlap, other: true };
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
