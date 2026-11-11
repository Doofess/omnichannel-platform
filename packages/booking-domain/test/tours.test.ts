import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  ROLE,
  can,
  defaultColourKey,
  render,
  DomainError,
  ERROR_HTTP_STATUS,
  TOUR_MINUTES,
  TOUR_CANCEL_REASONS,
  tourAllowedActions,
  assertTourCan,
  mayBookTourFor,
  currentTourMark,
  checkTourStart,
  nextFreeTourStart,
  type Actor,
  type TourFacts,
  type RegularHoursRow,
  type SpecialDate,
  type Locale,
} from '../src/index.js';

const at = (local: string) => Temporal.PlainDateTime.from(local).toZonedDateTime('Asia/Jerusalem').toInstant();
const t = (s: string) => Temporal.PlainTime.from(s);
const actor = (role: Actor['role'], staffId: string | null = 's1'): Actor => ({
  role,
  staffId,
  memberId: role === 'member' ? 'm1' : null,
  trainsMember: false,
});
const NOW = at('2026-11-10T10:00');
const tour = (over: Partial<TourFacts> = {}): TourFacts => ({
  giverStaffId: 's1',
  status: 'confirmed',
  startsAt: at('2026-11-10T11:00'),
  guestErased: false,
  ...over,
});
const started = (over: Partial<TourFacts> = {}) => tour({ startsAt: at('2026-11-10T09:00'), ...over });

// Landmark TLV: Sun-Thu 06-23, Fri 07-17, Sat 08-13 and 17-22.
const HOURS: RegularHoursRow[] = [
  ...[0, 1, 2, 3, 4].map((weekday) => ({ weekday, start: t('06:00'), end: t('23:00') })),
  { weekday: 5, start: t('07:00'), end: t('17:00') },
  { weekday: 6, start: t('08:00'), end: t('13:00') },
  { weekday: 6, start: t('17:00'), end: t('22:00') },
];
const NONE: SpecialDate[] = [];
const FRIDAY = '2026-11-13';

describe('tour permissions', () => {
  it('grants tours.read, manage_own and manage per role', () => {
    expect(can(ROLE.receptionist, 'tours.manage_own')).toBe(true);
    expect(can(ROLE.fitness_manager, 'tours.read')).toBe(true);
    expect(can(ROLE.fitness_manager, 'tours.manage')).toBe(false);
    for (const r of [ROLE.manager, ROLE.vice_manager, ROLE.area_manager, ROLE.chain_admin]) {
      expect(can(r, 'tours.manage')).toBe(true);
      expect(can(r, 'tours.read')).toBe(true);
      expect(can(r, 'tours.manage_own')).toBe(false);
    }
    expect(can(ROLE.receptionist, 'tours.read')).toBe(true);
    expect(can(ROLE.receptionist, 'tours.manage')).toBe(false);
    for (const r of [ROLE.trainer, ROLE.consultant, ROLE.member]) {
      expect(can(r, 'tours.read')).toBe(false);
      expect(can(r, 'tours.manage_own')).toBe(false);
      expect(can(r, 'tours.manage')).toBe(false);
    }
  });
  it('colour, errors and constants', () => {
    expect(defaultColourKey('tour')).toBe('violet');
    expect(ERROR_HTTP_STATUS.TOUR_GIVER_INVALID).toBe(422);
    expect(ERROR_HTTP_STATUS.TOUR_NOT_STARTED).toBe(409);
    expect(TOUR_MINUTES).toBe(10);
    expect([...TOUR_CANCEL_REASONS]).toEqual(['guest_cancelled', 'guest_no_answer', 'other']);
  });
});

describe('tourAllowedActions', () => {
  const rec = actor(ROLE.receptionist);
  it('receptionist on own future tour', () => {
    expect(tourAllowedActions(rec, tour(), NOW)).toEqual(['move', 'cancel', 'edit_guest', 'prepared_whatsapp']);
  });
  it('receptionist on own started tour', () => {
    expect(tourAllowedActions(rec, started(), NOW)).toEqual(['edit_guest', 'mark', 'prepared_whatsapp']);
  });
  it('receptionist on another receptionist tour', () => {
    expect(tourAllowedActions(rec, tour({ giverStaffId: 's2' }), NOW)).toEqual(['prepared_whatsapp']);
  });
  it('vice manager after start gets all five', () => {
    expect(tourAllowedActions(actor(ROLE.vice_manager, 'v1'), started(), NOW)).toEqual([
      'move',
      'cancel',
      'edit_guest',
      'mark',
      'prepared_whatsapp',
    ]);
  });
  it('fitness manager reads and prepares a message only', () => {
    expect(tourAllowedActions(actor(ROLE.fitness_manager, 'f1'), tour(), NOW)).toEqual(['prepared_whatsapp']);
  });
  it('an erased guest on own past tour allows only mark', () => {
    expect(tourAllowedActions(rec, started({ guestErased: true }), NOW)).toEqual(['mark']);
  });
  it('a cancelled tour allows nothing', () => {
    expect(tourAllowedActions(rec, tour({ status: 'cancelled' }), NOW)).toEqual([]);
    expect(tourAllowedActions(actor(ROLE.manager, 'm9'), tour({ status: 'cancelled' }), NOW)).toEqual([]);
  });
  it('trainer, consultant and member get nothing', () => {
    for (const r of [ROLE.trainer, ROLE.consultant, ROLE.member] as const) {
      expect(tourAllowedActions(actor(r), tour(), NOW)).toEqual([]);
    }
  });
});

describe('assertTourCan', () => {
  const rec = actor(ROLE.receptionist);
  const code = (f: () => void) => {
    try {
      f();
    } catch (e) {
      return e instanceof DomainError ? e.code : 'other';
    }
    return null;
  };
  it('FORBIDDEN first', () => {
    expect(code(() => assertTourCan('move', actor(ROLE.trainer), tour({ status: 'cancelled' }), NOW))).toBe('FORBIDDEN');
    expect(code(() => assertTourCan('move', rec, tour({ giverStaffId: 's2' }), NOW))).toBe('FORBIDDEN');
  });
  it('APPOINTMENT_CANCELLED for a cancelled tour', () => {
    expect(code(() => assertTourCan('move', rec, tour({ status: 'cancelled' }), NOW))).toBe('APPOINTMENT_CANCELLED');
  });
  it('move and cancel after start need tours.manage', () => {
    expect(code(() => assertTourCan('move', rec, started(), NOW))).toBe('APPOINTMENT_IN_PAST');
    expect(code(() => assertTourCan('cancel', rec, started(), NOW))).toBe('APPOINTMENT_IN_PAST');
    expect(code(() => assertTourCan('move', actor(ROLE.manager, 'm9'), started(), NOW))).toBeNull();
  });
  it('mark before start is TOUR_NOT_STARTED, after start passes, also for an erased guest', () => {
    expect(code(() => assertTourCan('mark', rec, tour(), NOW))).toBe('TOUR_NOT_STARTED');
    expect(code(() => assertTourCan('mark', rec, started(), NOW))).toBeNull();
    expect(code(() => assertTourCan('mark', rec, started({ guestErased: true }), NOW))).toBeNull();
  });
  it('edit_guest and prepared_whatsapp after the erase are CONTACT_UNAVAILABLE', () => {
    expect(code(() => assertTourCan('edit_guest', rec, tour({ guestErased: true }), NOW))).toBe('CONTACT_UNAVAILABLE');
    expect(code(() => assertTourCan('prepared_whatsapp', rec, tour({ guestErased: true }), NOW))).toBe(
      'CONTACT_UNAVAILABLE',
    );
    expect(code(() => assertTourCan('edit_guest', rec, tour(), NOW))).toBeNull();
  });
});

describe('mayBookTourFor', () => {
  it('receptionist for themselves only; manager for anyone; fitness manager nobody', () => {
    const rec = actor(ROLE.receptionist);
    expect(mayBookTourFor(rec, 's1')).toBe(true);
    expect(mayBookTourFor(rec, 's2')).toBe(false);
    expect(mayBookTourFor(actor(ROLE.manager, 'm9'), 's2')).toBe(true);
    expect(mayBookTourFor(actor(ROLE.fitness_manager, 'f1'), 'f1')).toBe(false);
    expect(mayBookTourFor(actor(ROLE.trainer), 's1')).toBe(false);
  });
});

describe('currentTourMark', () => {
  it('rounds down to the 5-minute mark', () => {
    expect(currentTourMark(at('2026-11-10T10:07:09')).equals(at('2026-11-10T10:05'))).toBe(true);
    expect(currentTourMark(at('2026-11-10T10:05:00')).equals(at('2026-11-10T10:05'))).toBe(true);
  });
});

describe('checkTourStart', () => {
  const code = (startsAt: Temporal.Instant, now: Temporal.Instant, sp: SpecialDate[] = NONE) => {
    try {
      checkTourStart(startsAt, now, HOURS, sp);
    } catch (e) {
      return e instanceof DomainError ? e.code : 'other';
    }
    return null;
  };
  const earlyNow = at('2026-11-10T08:00');
  it('Friday 16:50 passes, 16:55 is outside hours', () => {
    expect(code(at(`${FRIDAY}T16:50`), earlyNow)).toBeNull();
    expect(code(at(`${FRIDAY}T16:55`), earlyNow)).toBe('OUTSIDE_BRANCH_HOURS');
  });
  it('off a 5-minute mark is INVALID_REQUEST', () => {
    expect(code(at(`${FRIDAY}T10:03`), earlyNow)).toBe('INVALID_REQUEST');
  });
  it('the current mark passes, earlier is in the past', () => {
    const now = at('2026-11-10T10:07');
    expect(code(at('2026-11-10T10:05'), now)).toBeNull();
    expect(code(at('2026-11-10T10:00'), now)).toBe('APPOINTMENT_IN_PAST');
  });
  it('a start computed just before a mark still passes for 60 seconds after it', () => {
    expect(code(at('2026-11-10T10:00'), at('2026-11-10T10:05:00'))).toBeNull();
    expect(code(at('2026-11-10T10:00'), at('2026-11-10T10:05:59'))).toBeNull();
    expect(code(at('2026-11-10T10:00'), at('2026-11-10T10:06:00'))).toBe('APPOINTMENT_IN_PAST');
    expect(code(at('2026-11-10T09:55'), at('2026-11-10T10:05:30'))).toBe('APPOINTMENT_IN_PAST');
  });
  it('a closed special date is outside hours', () => {
    const closed: SpecialDate[] = [{ date: Temporal.PlainDate.from(FRIDAY), closed: true, windows: [] }];
    expect(code(at(`${FRIDAY}T10:00`), earlyNow, closed)).toBe('OUTSIDE_BRANCH_HOURS');
  });
  it('2027-03-26 (spring DST change): 10:00 local passes and ends at 10:10 local', () => {
    const start = at('2027-03-26T10:00');
    expect(code(start, at('2027-03-25T08:00'))).toBeNull();
    const end = start.add({ minutes: TOUR_MINUTES });
    expect(end.toZonedDateTimeISO('Asia/Jerusalem').toPlainTime().toString()).toBe('10:10:00');
  });
});

describe('nextFreeTourStart', () => {
  const busy = (a: string, b: string) => ({ startsAt: at(a), endsAt: at(b) });
  const early = at('2026-11-09T08:00');
  it('skips a busy range', () => {
    const r = nextFreeTourStart(at(`${FRIDAY}T10:00`), early, [busy(`${FRIDAY}T10:00`, `${FRIDAY}T10:30`)], HOURS, NONE);
    expect(r?.equals(at(`${FRIDAY}T10:30`))).toBe(true);
  });
  it('is null when busy until the end of a Friday', () => {
    const r = nextFreeTourStart(at(`${FRIDAY}T10:00`), early, [busy(`${FRIDAY}T09:00`, `${FRIDAY}T16:55`)], HOURS, NONE);
    expect(r).toBeNull();
  });
  it('starts at opening on a Sunday when from is before it', () => {
    const r = nextFreeTourStart(at('2026-11-15T05:30'), early, [], HOURS, NONE);
    expect(r?.equals(at('2026-11-15T06:00'))).toBe(true);
  });
  it('never returns a start before the current mark', () => {
    const r = nextFreeTourStart(at('2026-11-10T09:00'), at('2026-11-10T10:07'), [], HOURS, NONE);
    expect(r?.equals(at('2026-11-10T10:05'))).toBe(true);
  });
  it('stays on the local date of from: a late evening from never yields the next morning', () => {
    // Sunday 23:58 rounds up to Monday 00:00; Monday opens at 06:00, but that is another day
    const r = nextFreeTourStart(at('2026-11-15T23:58'), early, [], HOURS, NONE);
    expect(r).toBeNull();
  });
});

describe('tour notices', () => {
  const T1 = at('2026-11-10T11:05');
  const T2 = at('2026-11-12T17:30');
  const he = (form: Locale['form']): Locale => ({ language: 'he', form });
  const EN: Locale = { language: 'en', form: 'slash' };
  const cases = [
    ['tour_booked_for_you', { actor_name: 'Dana', starts_at: T1 }],
    ['tour_moved_for_you', { actor_name: 'Dana', from: T1, to: T2 }],
    ['tour_cancelled_for_you', { actor_name: 'Dana', starts_at: T1 }],
    ['tour_taken_from_you', { actor_name: 'Dana', starts_at: T1 }],
  ] as const;
  it.each(cases)('%s renders in he (three forms) and en', (key, args) => {
    for (const form of ['masculine', 'feminine', 'slash'] as const) {
      const r = render(key, args as never, he(form));
      expect(r.title.length).toBeGreaterThan(0);
      expect(r.body).toContain('Dana');
      expect(r.body).toMatch(/\d\d:\d\d/);
      expect(r.body).not.toMatch(/undefined/);
    }
    const en = render(key, args as never, EN);
    expect(en.body).toContain('Dana');
  });
  it('puts the action in the passive and names no gendered guest word', () => {
    const moved = render('tour_moved_for_you', cases[1][1] as never, he('masculine'));
    expect(moved.title).toBe('הסיור שלך הוזז');
    expect(moved.body).toContain('Dana');
    expect(render('tour_cancelled_for_you', cases[2][1] as never, he('feminine')).title).toBe('הסיור שלך בוטל');
    expect(render('tour_booked_for_you', cases[0][1] as never, EN).title).toBe('Tour booked for you');
  });
});
