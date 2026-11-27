import { useEffect, useRef, useState } from 'react';
import type { AppointmentType, CreateTourBody, EditTourGuestBody, MoveTourBody, Tour, TourGiver } from '@omni/api-contract';
import { formatTime, phoneForEditing, readPhoneField, todayLocal } from '@omni/client-core';
import type { StaffPowers } from '@omni/client-core/staff';
import { answerMayBeLost, failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { normalizePhone } from '../auth/support';
import type { ActingRole } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ChoiceSelect } from '../appointments/ChoiceSelect';
import { TOUR_TYPE_ID } from '../appointments/choices';
import { bookTour, editTourGuest, fetchTourGivers, moveTour } from './api';
import { currentMark, dateOf, endOf, startOf, timeOf } from './clock';
import { GuestFields } from './GuestFields';
import './tours.css';

export type TourDialogProps = {
  branchId: string;
  role: ActingRole;
  staff: StaffPowers;
  /** The signed-in staff member: the giver unless a manager picks another. */
  ownStaffId?: string | undefined;
  /**
   * Present: the dialog edits this tour instead of booking a new one: the guest's name and phone (with `edit_guest` and a
   * guest not yet erased) and the date, time and, for a manager, the giver (with `move`), all in one window.
   */
  tour?: Tour | undefined;
  onDone: (tour: Tour) => void;
  /** Edit only: the move was saved and the guest request then failed. The window stays; the owner shows the saved tour. */
  onPartial?: ((tour: Tour) => void) | undefined;
  /** Someone else changed the tour first (VERSION_CONFLICT): reload what the owner shows. */
  onConflict?: (() => void) | undefined;
  onClose: () => void;
  /** New tour only: the session types the role may book, for the type field on top (empty or absent: Tour alone, as fixed text). */
  types?: AppointmentType[] | undefined;
  /** New tour only: a session type was chosen in the type field; `date` is the day (yyyy-mm-dd) the form had reached. */
  onType?: ((typeId: string, date: string) => void) | undefined;
  /** New tour only: the giver the form opens with. */
  tourGiverId?: string | undefined;
  /** New tour only: the day (yyyy-mm-dd) the form opens on; today when absent. */
  initialDate?: string | undefined;
};

/**
 * Books a tour, or edits one (D382, D396-D404). A tour is ten minutes on a 5-minute mark: the person gives a date and
 * a time (5-minute steps) or presses Now, which is worked out when it is pressed, so a walk-in at 10:07 is 10:05
 * (never "in the past"). The range is shown before booking. A busy giver gets the giver's next free start as a
 * one-press booking. The phone is sent as E.164.
 *
 * Editing sends only what changed against the tour as it stands: the move first (the existing move request), then the
 * guest correction (the existing guest request) with the version the move returned. When the move is saved and the guest
 * request fails, the window stays and says so; its baseline is then the saved tour, so the next Save sends only the
 * guest request. Each request keeps its own idempotency key.
 */
export function TourDialog(props: TourDialogProps) {
  const { t } = useLocale();
  const { tour } = props;
  return <TourForm key={tour?.id ?? 'new'} {...props} title={t(tour ? 'tours.editTitle' : 'tours.newTitle')} />;
}

function TourForm({ branchId, role, staff, ownStaffId, tour, title, onDone, onPartial, onConflict, onClose, types, onType, tourGiverId, initialDate }: TourDialogProps & { title: string }) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const moving = tour !== undefined;
  const tourId = tour?.id;
  // What the viewer may edit: the time (`move`) and the guest (`edit_guest`, a guest not yet erased). A new tour has both.
  const canMove = !moving || tour.allowed_actions.includes('move');
  const editsGuest = moving && tour.allowed_actions.includes('edit_guest') && tour.guest !== null;
  const showGuest = !moving || editsGuest;
  // The tour as last known: the one the window opened with, then a saved move's answer, then any newer re-read.
  const known = useRef<Tour | undefined>(tour);
  const [timeSaved, setTimeSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(tour?.guest?.name ?? '');
  const [phone, setPhone] = useState(phoneForEditing(tour?.guest?.phone_e164 ?? ''));
  const [phoneError, setPhoneError] = useState(false);
  const [date, setDate] = useState(() => (tour ? dateOf(tour.starts_at) : (initialDate ?? todayLocal().toString())));
  const [time, setTime] = useState(() => (tour ? timeOf(tour.starts_at) : timeOf(currentMark().toString())));
  // A re-read with a higher version: every field the viewer has not touched follows the newer tour; a typed one stays.
  useEffect(() => {
    const prev = known.current;
    if (!tour) return;
    if (!prev) {
      known.current = tour;
      return;
    }
    if (tour.version < prev.version) return;
    if (tour.version > prev.version) {
      if (date === dateOf(prev.starts_at) && time === timeOf(prev.starts_at)) {
        setDate(dateOf(tour.starts_at));
        setTime(timeOf(tour.starts_at));
      }
      if (name === (prev.guest?.name ?? '')) setName(tour.guest?.name ?? '');
      if (phone === phoneForEditing(prev.guest?.phone_e164 ?? '')) setPhone(phoneForEditing(tour.guest?.phone_e164 ?? ''));
    }
    known.current = tour;
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new tour starts as a walk-in: its start is the 5-minute mark of the moment it is booked, until a date or time is typed.
  // One opened on another day (from the booking form) starts on that day instead.
  const [followNow, setFollowNow] = useState(!moving && (initialDate === undefined || initialDate === todayLocal().toString()));
  const [giverId, setGiverId] = useState(tour?.giver_staff_id ?? tourGiverId ?? '');
  // After a version conflict the tour is read again; when someone else changed its giver meanwhile, the picker follows,
  // so the next press never hands the tour back.
  const tourGiver = tour?.giver_staff_id;
  useEffect(() => {
    if (tourGiver !== undefined) setGiverId(tourGiver);
  }, [tourGiver]);
  const [givers, setGivers] = useState<TourGiver[]>([]);
  const [giversFailure, setGiversFailure] = useState<Failure | null>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const startsAt = startOf(date, time);
  const range = startsAt ? t('tours.range', { from: formatTime(startsAt), to: formatTime(endOf(startsAt)) }) : null;

  // A manager picks the giver from the branch's receptionists, each marked busy or free at the chosen time.
  const picksGiver = staff.booksAnyTour && canMove;
  useEffect(() => {
    if (!picksGiver) return;
    let live = true;
    void fetchTourGivers(branchId, role, startsAt ? { starts_at: startsAt, ...(tourId ? { tour_id: tourId } : {}) } : {}).then((r) => {
      if (!live) return;
      // A list that cannot be read is said: without it a new tour has no giver to choose and Book stays disabled.
      setGiversFailure(r.ok ? null : failureOf(r));
      if (!r.ok) return;
      setGivers(r.data);
      setGiverId((cur) => {
        if (r.data.some((g) => g.staff_id === cur)) return cur;
        // A tour's own giver who has since left the list stays: a move changes the time, never the giver, on its own.
        if (tour && cur === tour.giver_staff_id) return cur;
        // A new tour opens with no giver (D449): only a lone giver is chosen alone.
        if (!tour) return r.data.length === 1 ? r.data[0]!.staff_id : '';
        return (r.data.find((g) => g.staff_id === ownStaffId) ?? r.data.find((g) => g.free !== false) ?? r.data[0])?.staff_id ?? '';
      });
    });
    return () => {
      live = false;
    };
  }, [branchId, role, picksGiver, startsAt, ownStaffId, tourId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { submit, pending: submitting, failure: submitFailure, reset: resetSubmit } = useSubmit<CreateTourBody | MoveTourBody, Tour>(async (body, m) => {
    const r = tour ? await moveTour(branchId, tour.id, body as MoveTourBody, role, m) : await bookTour(branchId, body as CreateTourBody, role, m);
    if (alive.current && !r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict?.();
    return r;
  });
  // The guest correction is its own request with its own idempotency key.
  const guestSend = useSubmit<EditTourGuestBody, Tour>(async (body, m) => {
    const r = await editTourGuest(branchId, tourId!, body, role, m);
    if (alive.current && !r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict?.();
    return r;
  });
  const pending = submitting || guestSend.pending || saving;
  const failure = guestSend.failure ?? submitFailure;

  // Edit: the move and then the guest request, only those that changed (see the component's note).
  const saveEdit = async (override?: string) => {
    const base = known.current;
    if (!base || pending || !alive.current) return;
    let e164: string | null = null;
    if (editsGuest) {
      if (name.trim() === '') return;
      e164 = readPhoneField(phone.trim(), base.guest?.phone_e164 ?? null);
      if (!e164) {
        setPhoneError(true);
        phoneRef.current?.focus();
        return;
      }
    }
    const start = canMove ? (override ?? startsAt) : null;
    const giver = picksGiver && giverId && giverId !== base.giver_staff_id ? { giver_staff_id: giverId } : {};
    const moveChanged = start !== null && (Date.parse(start) !== Date.parse(base.starts_at) || 'giver_staff_id' in giver);
    const guestChanged = editsGuest && (name.trim() !== base.guest?.name || e164 !== base.guest?.phone_e164);
    if (!moveChanged && !guestChanged) {
      onClose();
      return;
    }
    if (override) {
      setDate(dateOf(override));
      setTime(timeOf(override));
    }
    setSaving(true);
    resetSubmit();
    guestSend.reset();
    try {
      let latest = base;
      if (moveChanged) {
        const r = await submit({ starts_at: start!, expected_version: base.version, ...giver });
        if (!r?.ok) return;
        latest = r.data;
        known.current = r.data;
        if (alive.current) setTimeSaved(true);
      }
      if (guestChanged) {
        const r = await guestSend.submit({ guest_name: name.trim(), guest_phone_e164: e164!, expected_version: latest.version });
        if (!r?.ok) {
          if (moveChanged && alive.current) onPartial?.(latest);
          return;
        }
        latest = r.data;
      }
      if (alive.current) onDone(latest);
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const send = async (override?: string) => {
    if (tour) {
      await saveEdit(override);
      return;
    }
    if (pending || !alive.current) return;
    const start = override ?? (followNow ? currentMark().toString() : startsAt);
    if (!start) return;
    if (override) {
      setDate(dateOf(override));
      setTime(timeOf(override));
      setFollowNow(false);
    }
    const e164 = normalizePhone(phone.trim());
    if (!e164) {
      setPhoneError(true);
      phoneRef.current?.focus();
      return;
    }
    const body: CreateTourBody = { starts_at: start, guest_name: name.trim(), guest_phone_e164: e164, ...(picksGiver && giverId ? { giver_staff_id: giverId } : {}) };
    const r = await submit(body);
    // A lost answer may have booked it: the retry must send this very start, so a Now that crosses a mark stops following.
    if (r && answerMayBeLost(r) && followNow && alive.current) {
      setDate(dateOf(start));
      setTime(timeOf(start));
      setFollowNow(false);
    }
    if (r?.ok && alive.current) onDone(r.data);
  };

  // The tour's own giver is always an option, so the select shows who has it even when the list no longer names them.
  const giverOptions: TourGiver[] =
    tour && givers.length > 0 && !givers.some((g) => g.staff_id === tour.giver_staff_id)
      ? [{ staff_id: tour.giver_staff_id, display_name: tour.giver_name }, ...givers]
      : givers;
  const slot = failure?.kind === 'problem' && failure.code === 'SLOT_UNAVAILABLE' ? failure.problem : null;
  const nextFree = slot?.nextFreeStartsAt ?? null;
  // A role that picks the giver books only once one is chosen.
  const canSend = (moving ? !editsGuest || name.trim() !== '' : name.trim() !== '' && (!picksGiver || giverId !== '')) && (!canMove || followNow || startsAt !== null);

  const typeText = (x: AppointmentType) => (lang === 'he' ? x.name_he : (x.name_en ?? x.name_he));
  const typeField = moving ? null : types && types.length > 0 ? (
    <ChoiceSelect
      label={t('appointments.typeLabel')}
      testId="book-type"
      value={TOUR_TYPE_ID}
      options={[...types.map((x) => ({ id: x.id, text: typeText(x) })), { id: TOUR_TYPE_ID, text: t('tours.label') }]}
      onPick={(id) => id !== TOUR_TYPE_ID && onType?.(id, date)}
    />
  ) : (
    <p className="book-meta" data-testid="book-type">
      {t('tours.label')}
    </p>
  );
  // A new tour always shows the field Book waits for, empty and disabled while there is nobody to choose (as on the phone).
  const giverField =
    picksGiver && (givers.length > 0 || !tour) ? (
      <ChoiceSelect
        required
        label={t(moving ? 'tours.giver' : 'appointments.staffLabel')}
        testId="tour-giver"
        value={giverId}
        options={giverOptions.map((g) => ({ id: g.staff_id, text: g.free === false ? `${g.display_name} (${t('tours.giverBusy')})` : g.display_name }))}
        onPick={setGiverId}
        disabled={givers.length === 0}
      />
    ) : null;

  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      closeDisabled={pending}
      actions={
        <Button variant="primary" {...(moving ? { icon: 'save' as const } : {})} busy={pending} disabled={!canSend} onClick={() => void send()}>
          {t(moving ? 'tours.save' : 'tours.book')}
        </Button>
      }
    >
      <form
        className="book-form tour-form"
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          // Enter in a field books (the footer button sits outside the form): one press, no native submit as well.
          if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
          e.preventDefault();
          if (canSend) void send();
        }}
      >
        {timeSaved && moving ? (
          <p className="appt-note" role="status">
            {t('tours.edit.timeSaved')}
          </p>
        ) : null}
        {failure && !slot ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {slot && failure ? (
          <Banner tone="danger">
            <span>{failureText(failure)}</span>
            {nextFree ? (
              <Button variant="secondary" className="tour-nextfree" busy={pending} onClick={() => void send(nextFree)}>
                {t('tours.bookAt', { time: formatTime(nextFree) })}
              </Button>
            ) : (
              <span className="tour-nofree">{t('tours.noFreeTime')}</span>
            )}
          </Banner>
        ) : null}
        {typeField}
        {giversFailure && !moving ? (
          <Banner tone="danger">{failureText(giversFailure)}</Banner>
        ) : null}
        {moving ? null : giverField}
        {showGuest ? (
          <GuestFields
            name={name}
            phone={phone}
            phoneError={phoneError}
            phoneRef={phoneRef}
            onName={setName}
            onPhone={(v) => {
              setPhone(v);
              setPhoneError(false);
            }}
          />
        ) : null}
        {canMove ? (
          <div className="tour-when">
            <label className="field">
              <span className="field-label">{t('tours.date')}</span>
              <input
                className="field-input"
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setFollowNow(false);
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">{t('tours.time')}</span>
              <input
                className="field-input"
                type="time"
                step={300}
                dir="ltr"
                value={time}
                onChange={(e) => {
                  setTime(e.target.value);
                  setFollowNow(false);
                }}
              />
            </label>
            {moving ? null : (
              <Button
                className="tour-now"
                aria-pressed={followNow}
                onClick={() => {
                  setDate(todayLocal().toString());
                  setTime(timeOf(currentMark().toString()));
                  setFollowNow(true);
                }}
              >
                {t('tours.now')}
              </Button>
            )}
          </div>
        ) : null}
        {range && canMove ? (
          <p className="tour-range" aria-live="polite">
            <bdi dir="ltr">{range}</bdi>
          </p>
        ) : null}
        {moving ? giverField : null}
      </form>
    </Dialog>
  );
}
