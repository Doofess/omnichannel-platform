import { Temporal } from 'temporal-polyfill';
import { DomainError } from './errors.js';
import { fitsBranchHours, type RegularHoursRow, type SpecialDate } from './branch-hours.js';
import type { Actor } from './permissions.js';
import { can } from './roles.js';
import { PILOT_TIME_ZONE, localDateOf } from './time.js';

/** Receptionist tours (D382, D396-D404): ten minutes, on a 5-minute mark, inside branch hours. */
export const TOUR_MINUTES = 10;
export const TOUR_CANCEL_REASONS = ['guest_cancelled', 'guest_no_answer', 'other'] as const;
export type TourCancelReason = (typeof TOUR_CANCEL_REASONS)[number];

export type TourAction = 'move' | 'cancel' | 'edit_guest' | 'mark' | 'prepared_whatsapp';

export type TourFacts = {
  giverStaffId: string;
  status: 'confirmed' | 'cancelled';
  startsAt: Temporal.Instant;
  guestErased: boolean;
};

const ORDER: readonly TourAction[] = ['move', 'cancel', 'edit_guest', 'mark', 'prepared_whatsapp'];
const MARK_MS = 5 * 60 * 1000;
/** A start computed just before a mark is still accepted this long after it (a retry after a lost answer). */
export const TOUR_START_GRACE_SECONDS = 60;

function isPast(tour: TourFacts, now: Temporal.Instant): boolean {
  return Temporal.Instant.compare(now, tour.startsAt) >= 0;
}

/** Who may do what, ignoring status, time and the erase. Permission lookups only, never role names (D290). */
function entitled(actor: Actor, tour: TourFacts): Set<TourAction> {
  if (!can(actor.role, 'tours.read')) return new Set();
  const out = new Set<TourAction>(['prepared_whatsapp']);
  const own = can(actor.role, 'tours.manage_own') && actor.staffId !== null && actor.staffId === tour.giverStaffId;
  if (can(actor.role, 'tours.manage') || own) for (const a of ['move', 'cancel', 'edit_guest', 'mark'] as const) out.add(a);
  return out;
}

const needsContact = (a: TourAction) => a === 'edit_guest' || a === 'prepared_whatsapp';
const isEdit = (a: TourAction) => a === 'move' || a === 'cancel';

/** Actions the actor may take on the tour right now, in a fixed order. A cancelled tour allows nothing. */
export function tourAllowedActions(actor: Actor, tour: TourFacts, now: Temporal.Instant): TourAction[] {
  if (tour.status === 'cancelled') return [];
  const past = isPast(tour, now);
  const mayCorrect = can(actor.role, 'tours.manage');
  const ok = entitled(actor, tour);
  return ORDER.filter(
    (a) =>
      ok.has(a) &&
      !(past && !mayCorrect && isEdit(a)) &&
      !(a === 'mark' && !past) &&
      !(tour.guestErased && needsContact(a)),
  );
}

/** Throws FORBIDDEN, APPOINTMENT_CANCELLED, APPOINTMENT_IN_PAST, TOUR_NOT_STARTED, CONTACT_UNAVAILABLE, in that order. */
export function assertTourCan(action: TourAction, actor: Actor, tour: TourFacts, now: Temporal.Instant): void {
  if (!entitled(actor, tour).has(action)) throw new DomainError('FORBIDDEN');
  if (tour.status === 'cancelled') throw new DomainError('APPOINTMENT_CANCELLED');
  const past = isPast(tour, now);
  if (isEdit(action) && !can(actor.role, 'tours.manage') && past) throw new DomainError('APPOINTMENT_IN_PAST');
  if (action === 'mark' && !past) throw new DomainError('TOUR_NOT_STARTED');
  if (needsContact(action) && tour.guestErased) throw new DomainError('CONTACT_UNAVAILABLE');
}

/** A tours.manage holder books for any giver; a tours.manage_own holder only for themselves. */
export function mayBookTourFor(actor: Actor, giverStaffId: string): boolean {
  if (can(actor.role, 'tours.manage')) return true;
  return can(actor.role, 'tours.manage_own') && actor.staffId !== null && actor.staffId === giverStaffId;
}

/** The 5-minute mark at or before `now`. */
export function currentTourMark(now: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.fromEpochMilliseconds(Math.floor(now.epochMilliseconds / MARK_MS) * MARK_MS);
}

function onMark(startsAt: Temporal.Instant): boolean {
  const z = startsAt.toZonedDateTimeISO(PILOT_TIME_ZONE);
  return z.minute % 5 === 0 && z.second === 0 && z.millisecond === 0 && z.microsecond === 0 && z.nanosecond === 0;
}

/**
 * INVALID_REQUEST off a 5-minute mark, APPOINTMENT_IN_PAST before the current mark (the previous mark still passes for
 * TOUR_START_GRACE_SECONDS after a mark), OUTSIDE_BRANCH_HOURS.
 */
export function checkTourStart(
  startsAt: Temporal.Instant,
  now: Temporal.Instant,
  regular: readonly RegularHoursRow[],
  specials: readonly SpecialDate[],
): void {
  if (!onMark(startsAt)) throw new DomainError('INVALID_REQUEST', 'a tour starts on a 5-minute mark');
  if (Temporal.Instant.compare(startsAt, currentTourMark(now.subtract({ seconds: TOUR_START_GRACE_SECONDS }))) < 0) throw new DomainError('APPOINTMENT_IN_PAST');
  const endsAt = startsAt.add({ minutes: TOUR_MINUTES });
  if (!fitsBranchHours(startsAt, endsAt, regular, specials, PILOT_TIME_ZONE)) throw new DomainError('OUTSIDE_BRANCH_HOURS');
}

/**
 * The first start at or after `from` and the current mark, on the same local date, that passes checkTourStart and
 * overlaps no busy range; null when the date has none.
 */
export function nextFreeTourStart(
  from: Temporal.Instant,
  now: Temporal.Instant,
  busy: readonly { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[],
  regular: readonly RegularHoursRow[],
  specials: readonly SpecialDate[],
): Temporal.Instant | null {
  const floor = Temporal.Instant.compare(from, currentTourMark(now)) >= 0 ? from : currentTourMark(now);
  let candidate = Temporal.Instant.fromEpochMilliseconds(Math.ceil(floor.epochMilliseconds / MARK_MS) * MARK_MS);
  const date = localDateOf(from, PILOT_TIME_ZONE);
  while (localDateOf(candidate, PILOT_TIME_ZONE).equals(date)) {
    const end = candidate.add({ minutes: TOUR_MINUTES });
    let passes = true;
    try {
      checkTourStart(candidate, now, regular, specials);
    } catch {
      passes = false;
    }
    if (
      passes &&
      !busy.some((b) => Temporal.Instant.compare(candidate, b.endsAt) < 0 && Temporal.Instant.compare(b.startsAt, end) < 0)
    ) {
      return candidate;
    }
    candidate = candidate.add({ minutes: 5 });
  }
  return null;
}
