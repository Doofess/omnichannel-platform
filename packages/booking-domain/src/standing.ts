import { Temporal } from 'temporal-polyfill';
import { weekdaySun0 } from './time.js';

/** A standing weekly time (D188). `weekday` is 0 = Sunday ... 6 = Saturday. */
export type StandingSlot = { weekday: number; localTime: Temporal.PlainTime; durationMinutes: number };

export const STANDING_SKIP_REASONS = [
  'OUTSIDE_BRANCH_HOURS',
  'OUTSIDE_AVAILABILITY',
  'NO_CREDIT',
  'PACKAGE_EXPIRED',
  'POLICY_UNRESOLVED',
  'MEMBER_OVERLAP',
  'SLOT_UNAVAILABLE',
  'MEMBER_INACTIVE',
  'TYPE_DISABLED',
  'PROVIDER_UNAVAILABLE',
  'INVALID_LOCAL_TIME',
] as const;
export type StandingSkipReason = (typeof STANDING_SKIP_REASONS)[number];

export const MAX_STANDING_SLOTS = 14;
const GRID_MINUTES = 30;

const minutesOf = (t: Temporal.PlainTime) => t.hour * 60 + t.minute;

/** A series has 1-14 slots on the 30-minute grid (D169); slots on one weekday must not overlap. */
export function validateStandingSlots(
  slots: readonly StandingSlot[],
): { ok: true } | { ok: false; field: string; reason: 'count' | 'weekday' | 'off_grid' | 'overlap' } {
  if (slots.length < 1 || slots.length > MAX_STANDING_SLOTS) return { ok: false, field: 'slots', reason: 'count' };
  for (const [i, s] of slots.entries()) {
    if (!Number.isInteger(s.weekday) || s.weekday < 0 || s.weekday > 6) {
      return { ok: false, field: `slots[${i}].weekday`, reason: 'weekday' };
    }
    const start = minutesOf(s.localTime);
    const onGrid =
      s.localTime.second === 0 &&
      s.localTime.millisecond === 0 &&
      s.localTime.microsecond === 0 &&
      s.localTime.nanosecond === 0 &&
      start % GRID_MINUTES === 0;
    if (!onGrid) return { ok: false, field: `slots[${i}].localTime`, reason: 'off_grid' };
    // The staff booking duration rule (booking-write.ts): 15–240 minutes in 15-minute steps.
    const d = s.durationMinutes;
    if (!Number.isInteger(d) || d < 15 || d > 240 || d % 15 !== 0) {
      return { ok: false, field: `slots[${i}].durationMinutes`, reason: 'off_grid' };
    }
  }
  for (const [i, a] of slots.entries()) {
    for (const [j, b] of slots.entries()) {
      if (j <= i || a.weekday !== b.weekday) continue;
      const aStart = minutesOf(a.localTime);
      const bStart = minutesOf(b.localTime);
      if (aStart < bStart + b.durationMinutes && bStart < aStart + a.durationMinutes) {
        return { ok: false, field: `slots[${j}]`, reason: 'overlap' };
      }
    }
  }
  return { ok: true };
}

/**
 * Indexes of slots that no single window of that weekday contains (D188: "inside the default week").
 * Touching windows are not merged; `dayOffset` 0 is Sunday.
 */
export function slotsOutsideTemplate(
  slots: readonly StandingSlot[],
  windows: readonly { dayOffset: number; localStart: Temporal.PlainTime; localEnd: Temporal.PlainTime }[],
): number[] {
  const outside: number[] = [];
  for (const [i, s] of slots.entries()) {
    const start = minutesOf(s.localTime);
    const end = start + s.durationMinutes;
    const contained = windows.some(
      (w) => w.dayOffset === s.weekday && minutesOf(w.localStart) <= start && end <= minutesOf(w.localEnd),
    );
    if (!contained) outside.push(i);
  }
  return outside;
}

/**
 * The real instants of one occurrence. A nonexistent local time (DST gap) is `INVALID_LOCAL_TIME`; an
 * ambiguous one (DST overlap) resolves to the earlier instant.
 */
export function occurrenceRange(
  localDate: Temporal.PlainDate,
  slot: StandingSlot,
  tz: string,
):
  | { ok: true; startsAt: Temporal.Instant; endsAt: Temporal.Instant }
  | { ok: false; reason: 'INVALID_LOCAL_TIME' } {
  const local = localDate.toPlainDateTime(slot.localTime);
  const zdt = local.toZonedDateTime(tz, { disambiguation: 'earlier' });
  // 'earlier' moves a gap time to before the gap, so a changed wall clock means the time did not exist.
  if (!zdt.toPlainDateTime().equals(local)) return { ok: false, reason: 'INVALID_LOCAL_TIME' };
  const startsAt = zdt.toInstant();
  return { ok: true, startsAt, endsAt: startsAt.add({ minutes: slot.durationMinutes }) };
}

/** Display-only instant for notices about a skipped occurrence; a gap time maps through the clock change. */
export function occurrenceDisplayInstant(localDate: Temporal.PlainDate, slot: StandingSlot, tz: string): Temporal.Instant {
  return localDate.toPlainDateTime(slot.localTime).toZonedDateTime(tz, { disambiguation: 'compatible' }).toInstant();
}

/** Dates in the inclusive week that fall on the slot's weekday and are not before `booksFrom`. */
export function occurrenceDates(
  weekStartsOn: Temporal.PlainDate,
  weekEndsOn: Temporal.PlainDate,
  slot: StandingSlot,
  booksFrom: Temporal.PlainDate,
): Temporal.PlainDate[] {
  const dates: Temporal.PlainDate[] = [];
  for (let day = weekStartsOn; Temporal.PlainDate.compare(day, weekEndsOn) <= 0; day = day.add({ days: 1 })) {
    if (weekdaySun0(day) === slot.weekday && Temporal.PlainDate.compare(day, booksFrom) >= 0) dates.push(day);
  }
  return dates;
}
