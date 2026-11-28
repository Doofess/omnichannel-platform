import { useEffect, useMemo, useState } from 'react';
import type { RequestPowers } from '@omni/client-core/requests';
import { isStaff, type StaffPowers } from '@omni/client-core/staff';
import type { Appointment, Tour } from '@omni/api-contract';
import { addDays, defaultRole, localDate, todayLocal, type PlainDate } from '@omni/client-core';
import { useLocale } from '../app/Providers';
import type { BookInitial } from '../appointments/BookDialog';
import { NewAppointmentDialog } from '../appointments/NewAppointmentDialog';
import { MoveDialog } from '../appointments/MoveDialog';
import { useWhenLines } from '../appointments/useWhen';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { useFeedback } from '../ui/FeedbackDialog';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icons';
import { Spinner } from '../ui/Spinner';
import { TourDetail } from '../tours/TourDetail';
import type { ActingRole } from './api';
import { DayView } from './DayView';
import { useDateText } from './dates';
import { DetailPane } from './DetailPane';
import { ListView } from './ListView';
import { MonthView } from './MonthView';
import { ProviderFilter } from './ProviderFilter';
import { SearchResults } from './SearchResults';
import { TypeFilter, useTypeChips, type TypeChip } from './TypeFilter';
import { TOURS_FILTER_ID, useTypeFilter } from './typeFilterPref';
import { useCalendar, useFailureText } from './useCalendar';
import { useCalendarView, type View } from './viewPref';
import { WeekView } from './WeekView';
import './calendar.css';

/** The icon before each view's word in the view switch, the same as the phone's view menu (S33). */
export const VIEW_ICONS: Record<View, IconName> = { day: 'calendar-dot', week: 'calendar-week', month: 'calendar-dots', list: 'list-bullets' };

/** `YYYY-MM-DD` to a civil date. Noon UTC is the same date in Asia/Jerusalem all year, so no zone maths is needed. */
const parseDay = (iso: string): PlainDate => localDate(`${iso}T12:00:00Z`);

/** The search waits this long after the last keystroke, and starts from this many characters (S31, D538). */
const SEARCH_DELAY_MS = 300;
const SEARCH_MIN_CHARS = 2;

/** Re-reads the clock once a minute for the now-line. Only the instant is used; every reading is in Asia/Jerusalem. */
function useNowIso(): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date().toISOString()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * The staff calendar (day, week, month and list). Mount it inside `Shell` once a staff member is signed in:
 * `<CalendarPage branchId={pilotBranchId} roles={rolesAt(me, branchId)} />`. `initialDay` (YYYY-MM-DD) is for tests.
 * The acting role is `role` when given, else `defaultRole(roles)`; a member-only account gets nothing here.
 */
export function CalendarPage({
  branchId,
  roles,
  role: actingRole,
  initialDay,
  ownStaffId,
  accountId,
  openAppointment,
  openTour,
  noChargeCancel,
  requestPowers,
  staff,
}: {
  branchId: string;
  roles: readonly ActingRole[];
  /** The acting role holds `credits.cancel_no_charge`; false when `/me` carries no role_permissions. */
  noChargeCancel?: boolean | undefined;
  /** The acting role's request powers: a role that may only request a no-charge cancel can ask for the workout back (D311). */
  requestPowers?: RequestPowers | undefined;
  /** The acting role's staff powers (D335): drag after the start, hand-off, bookable kinds, the receptionist's chips. */
  staff: StaffPowers;
  /** The role the user chose to act as (Account); the default of `roles` when absent. */
  role?: ActingRole | null | undefined;
  initialDay?: string;
  /** The caller's staff id at this branch, from `me`; the calendar reads the card for it only when absent. */
  ownStaffId?: string | undefined;
  /** The signed-in account: the chosen view is remembered per account on this PC. Nothing is stored without it. */
  accountId?: string | undefined;
  /** An appointment to open on first show (from the desk's today list): its day, in the day view, with its details. */
  openAppointment?: Appointment | null | undefined;
  /** A tour to open on first show (from the desk's today list, or a tour notice): its day, in the day view, with its details. */
  openTour?: Tour | null | undefined;
}) {
  const { t, dir } = useLocale();
  const dateText = useDateText();
  const failureText = useFailureText();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const nowIso = useNowIso();
  const role = actingRole === undefined ? defaultRole(roles) : actingRole;
  const staffRole = isStaff(role) ? (role as Exclude<typeof role, 'member'>) : null;

  // The view the person chose is remembered; opening a day from the week or the month shows the day view without
  // replacing that choice (as on the phone).
  const [remembered, remember] = useCalendarView(accountId);
  const [drilled, setDrilled] = useState(openAppointment != null || openTour != null);
  const view: View = drilled ? 'day' : remembered;
  const choose = (v: View) => {
    setDrilled(false);
    remember(v);
  };
  // Back returns straight to the view the page opened on, on the day now selected (D535). A page opened on an
  // appointment or tour started on the Day view, so Back shows the Day view again and leaves the remembered view as it is.
  const [first] = useState(() => ({ view, drilled }));
  const backToFirst = () => {
    if (view === first.view) return false;
    if (first.drilled) setDrilled(true);
    else choose(first.view);
    return true;
  };
  const [day, setDay] = useState<PlainDate>(() => (openAppointment ? localDate(openAppointment.starts_at) : openTour ? localDate(openTour.starts_at) : initialDay ? parseDay(initialDay) : todayLocal()));
  const [providerId, setProviderId] = useState<string | null>(null);
  // The search box (S31): what is typed, and the trimmed term it settled on after the pause. A term of two characters or
  // more puts the results in the body in place of the view; Escape in the box empties it at once.
  const [searchText, setSearchText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setTerm(searchText.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [searchText]);
  const searching = term.length >= SEARCH_MIN_CHARS && searchText.trim().length >= SEARCH_MIN_CHARS;
  const [openId, setOpenId] = useState<string | null>(openAppointment?.id ?? null);
  const [booking, setBooking] = useState<{ initial?: BookInitial } | null>(null);
  const [booked, setBooked] = useState<Appointment | null>(openAppointment ?? null);
  // A tour is opened in its own pane; the pane of an appointment and the pane of a tour are never both open.
  const [openTourId, setOpenTourId] = useState<string | null>(openTour?.id ?? null);
  const [bookedTour, setBookedTour] = useState<Tour | null>(openTour ?? null);
  const [newTour, setNewTour] = useState(false);
  // A block dropped on another start: the MoveDialog opens on it and re-reads the appointment before anything is sent.
  // The details pane's latest re-read: it overrides the row's claim of what the open block may do.
  const [paneFresh, setPaneFresh] = useState<Appointment | null>(null);
  const [moving, setMoving] = useState<{ appt: Appointment; startsAt: string } | null>(null);
  const span = view === 'month' ? 'month' : view === 'list' ? 'list' : 'week';
  const { days, scoped, ownStaffId: ownId, appts, providers, tours, givers, observances, failures, refresh, reload } = useCalendar({ branchId, role: staffRole, day, providerId, ownStaffId, span, seesTours: staff.seesTours });
  const today = localDate(nowIso);
  // The type filter (D260): the chips show when the role sees two or more types. It narrows what the views draw, not
  // the booking dialog, slot clicks or free times, and not the details pane's lookup.
  const typeChips = useTypeChips(branchId, staffRole, staff.meetingsOnly);
  // The Tours chip (fixed id `__tours`) sits after the appointment types for a role that sees tours.
  const chips = useMemo<TypeChip[]>(
    () => (staff.seesTours ? [...typeChips, { type: { id: TOURS_FILTER_ID, name_he: t('tours.filter'), name_en: t('tours.filter') }, colourKey: 'violet' }] : typeChips),
    [typeChips, staff.seesTours, t],
  );
  const typeList = useMemo(() => chips.map((c) => c.type), [chips]);
  const typeFilter = useTypeFilter(accountId, typeList);
  const filtering = chips.length >= 2 && typeFilter.hidden.size > 0;
  const shownAppts = useMemo(() => (appts && filtering ? appts.filter((a) => !typeFilter.hidden.has(a.type.id)) : appts), [appts, filtering, typeFilter.hidden]);
  const shownTours = useMemo(() => (typeFilter.hidden.has(TOURS_FILTER_ID) ? [] : tours), [tours, typeFilter.hidden]);

  // One step back or forward: a day, a week or a month (the list has no period).
  const shift = (d: PlainDate, n: 1 | -1) => (view === 'month' ? d.add({ months: n }) : addDays(d, n * (view === 'day' ? 1 : 7)));
  const go = (d: PlainDate) => {
    setDay(d);
    setOpenId(null);
    setOpenTourId(null);
  };
  const drill = (d: PlainDate) => {
    setDay(d);
    setDrilled(true);
    setOpenId(null);
    setOpenTourId(null);
  };

  // ← / → move a day or week, mirrored in right-to-left; T jumps to today; Esc closes the details. Alt+Left, the
  // keyboard's Back key and the mouse's Back button go back to the first view (D535); Alt+Left is Back in either
  // direction, as in Windows itself.
  const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
  const back = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
  useEffect(() => {
    // A dialog that is open, or one the event comes from, owns its keys and clicks.
    const inDialog = (el: EventTarget | null) => Boolean(booking || moving || newTour) || (el instanceof HTMLElement && el.closest('dialog') !== null);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || inDialog(e.target)) return;
      const el = e.target;
      const typing = el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA'].includes(el.tagName));
      // Back is taken from the provider picker too: focus stays on it after a pick.
      const altLeft = e.key === 'ArrowLeft' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (!typing && (altLeft || e.key === 'BrowserBack')) {
        if (backToFirst()) e.preventDefault();
        return;
      }
      if (typing || (el instanceof HTMLElement && el.tagName === 'SELECT')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (view !== 'list' && e.key === forward) go(shift(day, 1));
      else if (view !== 'list' && e.key === back) go(shift(day, -1));
      else if (view !== 'list' && (e.key === 't' || e.key === 'T' || e.code === 'KeyT')) go(todayLocal());
      else if (e.key === 'Escape' && (openId || openTourId)) {
        setOpenId(null);
        setOpenTourId(null);
      }
      else return;
      e.preventDefault();
    };
    // The mouse's Back button (the first side button) is button 3.
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 || e.defaultPrevented || inDialog(e.target)) return;
      if (backToFirst()) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouse);
    };
  }); // re-bound each render: the handlers close over the current day, view and open appointment

  if (!staffRole) return null;
  const open = appts?.find((a) => a.id === openId) ?? (booked?.id === openId ? booked : null);
  const openedTour = openTourId === null ? null : (tours.find((x) => x.id === openTourId) ?? (bookedTour?.id === openTourId ? bookedTour : null));
  const title = { day: dateText.day(day), week: dateText.week(days), month: dateText.month(day.year, day.month), list: t('appointments.upcoming') }[view];
  const prevLabel = { day: t('calendar.prevDay'), week: t('appointments.prevWeek'), month: t('calendar.prevMonth'), list: '' }[view];
  const nextLabel = { day: t('calendar.nextDay'), week: t('appointments.nextWeek'), month: t('calendar.nextMonth'), list: '' }[view];
  const loading = view === 'list' ? false : appts === null;
  // The list reads its own pages: a trainer or consultant waits for their staff id so it never shows other people's rows.
  const listProvider = scoped ? ownId : providerId;
  const gridProps = {
    appts: shownAppts ?? [],
    observances,
    today,
    nowIso,
    selectedId: open?.id ?? null,
    onOpen: (id: string) => {
      setOpenTourId(null);
      setOpenId(id);
    },
    tours: shownTours,
    selectedTourId: openedTour?.id ?? null,
    onOpenTour: (id: string) => {
      setOpenId(null);
      setOpenTourId(id);
    },
    onMove: (a: Appointment, startsAt: string) => setMoving({ appt: a, startsAt }),
    // A drag starts only for a block that can move now (Review Focus 3), so a drop never opens a dialog that cannot
    // send. After the start only a role with appointments.correct_after_start moves (D141, D335). The pane's fresh read, when it is this block's, wins.
    canDrag: (a: Appointment) => {
      const now = paneFresh?.id === a.id ? paneFresh : a;
      return now.allowed_actions.includes('move') && (staff.correctAfterStart || Date.parse(now.starts_at) > Date.parse(nowIso));
    },
    onSlot: (d: PlainDate, minutes: number) => setBooking({ initial: { date: d, minutes, ...(providerId ? { providerId } : {}) } }),
  };
  // The appointment just booked: show its day, keep it in the details, and read the calendar again.
  // A row of the list opens its details; the list's own row stands in until the pane's fresh read answers.
  const onOpenRow = (id: string, a: Appointment) => {
    setBooked(a);
    setOpenTourId(null);
    setOpenId(id);
  };
  const onOpenTourRow = (x: Tour) => {
    setBookedTour(x);
    setOpenId(null);
    setOpenTourId(x.id);
  };
  // The tour just booked: show its day, open its details, and read the calendar again.
  const onTourBooked = (x: Tour) => {
    setNewTour(false);
    setBooking(null);
    onOpenTourRow(x);
    setDay(localDate(x.starts_at));
    reload();
  };
  // A write in the tour pane (moved, cancelled, marked, corrected): read the calendar again and follow it to its week.
  const onTourChanged = (x?: Tour) => {
    if (x) {
      setBookedTour(x);
      const d = localDate(x.starts_at);
      if (view !== 'list' && !days.some((dd) => dd.equals(d))) setDay(d);
    }
    reload();
  };
  const onBooked = (a: Appointment) => {
    setBooking(null);
    setNewTour(false);
    success(t('feedback.booked'), whenLines(a, { provider: true }));
    setBooked(a);
    setDay(localDate(a.starts_at));
    setOpenId(a.id);
    reload();
  };

  // An action in the details pane changed the appointment (moved, handed off, cancelled, recoloured): read the calendar
  // again, and follow the appointment to its week when it left this one.
  const onChanged = (a?: Appointment) => {
    if (a) {
      setBooked(a);
      const d = localDate(a.starts_at);
      if (view !== 'list' && !days.some((x) => x.equals(d))) setDay(d);
    }
    reload();
  };
  const onMoved = (a: Appointment) => {
    setMoving(null);
    success(t('feedback.moved'), whenLines(a, { provider: true }));
    onChanged(a);
  };

  return (
    <section className="cal" data-selected-day={day.toString()} data-cal-view={view} aria-busy={loading}>
      <header className="cal-bar">
        {view !== 'list' ? (
          <div className="cal-nav">
            <button type="button" className="cal-iconbtn" aria-label={prevLabel} onClick={() => go(shift(day, -1))}>
              <Icon name="caret-left" size={16} tone={false} />
            </button>
            <button type="button" className="cal-iconbtn" aria-label={nextLabel} onClick={() => go(shift(day, 1))}>
              <Icon name="caret-right" size={16} tone={false} />
            </button>
            <button type="button" className="cal-today" onClick={() => go(todayLocal())}>
              {t('appointments.today')}
            </button>
          </div>
        ) : null}
        <h2 className="cal-title" aria-live="polite">
          {title}
        </h2>
        {loading && failures.length === 0 ? <Spinner /> : null}
        <div className="cal-tools">
          <div className="cal-searchbox">
            <Icon name="magnifying-glass" size={16} tone={false} />
            <input
              type="search"
              className="field-input cal-search"
              aria-label={t('appointments.search.field')}
              placeholder={t('appointments.search.field')}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || searchText === '') return;
                e.preventDefault();
                setSearchText('');
                setTerm('');
              }}
            />
          </div>
          <Button variant="primary" icon="add" onClick={() => setBooking({})}>
            {t('calendar.newAppointment')}
          </Button>
          {staff.booksOwnTours || staff.booksAnyTour ? (
            <Button variant="secondary" onClick={() => setNewTour(true)}>
              {t('tours.new')}
            </Button>
          ) : null}
          {chips.length >= 2 ? <TypeFilter types={chips} hidden={typeFilter.hidden} onChange={typeFilter.toggle} /> : null}
          {!scoped ? <ProviderFilter providers={providers} givers={givers} value={providerId} onChange={(id) => { setProviderId(id); setOpenId(null); setOpenTourId(null); }} /> : null}
          <div className="cal-seg" role="group" aria-label={t('calendar.view.label')}>
            {(['day', 'week', 'month', 'list'] as const).map((v) => (
              <button key={v} type="button" data-view={v} aria-pressed={view === v} onClick={() => choose(v)}>
                <Icon name={VIEW_ICONS[v]} size={16} />
                {t(`calendar.view.${v}`)}
              </button>
            ))}
          </div>
        </div>
      </header>
      {[...new Set(failures.map(failureText))].map((text) => (
        <Banner key={text} tone="danger">
          {text}
        </Banner>
      ))}
      <div className="cal-body">
        <div className="cal-grid">
          {searching ? (
            <SearchResults branchId={branchId} role={staffRole} term={term} refresh={refresh} selectedId={open?.id ?? null} selectedTourId={openedTour?.id ?? null} onOpen={onOpenRow} onOpenTour={onOpenTourRow} />
          ) : view === 'day' ? (
            <DayView day={day} {...gridProps} />
          ) : view === 'week' ? (
            <WeekView days={days} {...gridProps} onDay={drill} />
          ) : view === 'month' ? (
            <MonthView
              month={day.toPlainYearMonth()}
              appts={shownAppts ?? []}
              observances={observances}
              today={today}
              selectedId={open?.id ?? null}
              onOpen={gridProps.onOpen}
              onDay={drill}
              tours={shownTours}
              selectedTourId={openedTour?.id ?? null}
              onOpenTour={gridProps.onOpenTour}
            />
          ) : listProvider !== null || !scoped ? (
            <ListView hiddenTypes={filtering ? typeFilter.hidden : undefined} branchId={branchId} role={staffRole} providerId={listProvider} refresh={refresh} selectedId={open?.id ?? null} onOpen={onOpenRow} withTours={staff.seesTours} selectedTourId={openedTour?.id ?? null} onOpenTour={onOpenTourRow} />
          ) : null}
        </div>
        {openedTour ? <TourDetail key={openedTour.id} tour={openedTour} branchId={branchId} role={staffRole} staff={staff} ownStaffId={ownId ?? undefined} onClose={() => setOpenTourId(null)} onChanged={onTourChanged} /> : null}
        {open && !openedTour ? <DetailPane key={open.id} appt={open} branchId={branchId} role={staffRole} staff={staff} noChargeCancel={noChargeCancel} requestPowers={requestPowers} onClose={() => setOpenId(null)} onChanged={onChanged} onFresh={setPaneFresh} /> : null}
      </div>
      {newTour ? (
        <NewAppointmentDialog
          start="tour"
          // The calendar filtered to one receptionist: the new tour opens on them.
          tourGiverId={providerId !== null && givers.some((g) => g.staff_id === providerId) ? providerId : undefined}
          branchId={branchId}
          role={staffRole}
          staff={staff}
          ownStaffId={ownId ?? undefined}
          onBooked={onBooked}
          onTourDone={onTourBooked}
          onClose={() => setNewTour(false)}
        />
      ) : null}
      {moving ? (
        <MoveDialog
          open
          branchId={branchId}
          role={staffRole}
          appt={moving.appt}
          initialStartsAt={moving.startsAt}
          onMoved={onMoved}
          onConflict={reload}
          onClose={() => setMoving(null)}
        />
      ) : null}
      {booking ? (
        <NewAppointmentDialog
          branchId={branchId}
          role={staffRole}
          staff={staff}
          ownStaffId={ownId ?? undefined}
          initial={booking.initial}
          onBooked={onBooked}
          onTourDone={onTourBooked}
          onClose={() => setBooking(null)}
        />
      ) : null}
    </section>
  );
}
