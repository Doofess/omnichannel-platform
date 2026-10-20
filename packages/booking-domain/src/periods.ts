import { Temporal } from 'temporal-polyfill';
import { DomainError } from './errors.js';
import { PILOT_TIME_ZONE, localInstant, weekdaySun0 } from './time.js';

export type PeriodKind = 'weekly' | 'two_weekly';

/** How far ahead the worker creates draft periods (days). */
export const PERIOD_HORIZON_DAYS = 28;

const NOON = Temporal.PlainTime.from('12:00');
const SIX_PM = Temporal.PlainTime.from('18:00');

/** Period boundaries and deadlines (D113/D125/D126/D147), built from the local calendar. */
export function periodSchedule(input: {
  startsOn: Temporal.PlainDate;
  kind: PeriodKind;
  anchorSunday: Temporal.PlainDate | null;
  timeZone: string;
}): {
  startsOn: Temporal.PlainDate;
  endsOn: Temporal.PlainDate;
  locksAt: Temporal.Instant;
  lockReminderAt: Temporal.Instant;
} {
  const { startsOn, kind, anchorSunday, timeZone } = input;
  if (weekdaySun0(startsOn) !== 0) {
    throw new DomainError('INVALID_REQUEST', 'period must start on a Sunday');
  }
  if (kind === 'two_weekly') {
    if (anchorSunday === null) {
      throw new DomainError('CONFIGURATION_INCOMPLETE', 'consultant anchor Sunday is not configured');
    }
    const days = anchorSunday.until(startsOn, { largestUnit: 'days' }).days;
    if (((days % 14) + 14) % 14 !== 0) {
      throw new DomainError('INVALID_REQUEST', 'two-weekly period is not aligned with the anchor Sunday');
    }
  }
  return {
    startsOn,
    endsOn: startsOn.add({ days: kind === 'weekly' ? 7 : 14 }),
    locksAt: localInstant(startsOn.subtract({ days: 2 }), NOON, timeZone),
    lockReminderAt: localInstant(startsOn.subtract({ days: 4 }), SIX_PM, timeZone),
  };
}

export function isPeriodEditable(locksAt: Temporal.Instant, now: Temporal.Instant): boolean {
  return Temporal.Instant.compare(now, locksAt) < 0;
}

/**
 * Period start Sundays the worker should create: Sundays strictly after `today`, up to `today + horizonDays`
 * inclusive. Two-weekly keeps those aligned with the anchor (D147); a missing anchor throws
 * `CONFIGURATION_INCOMPLETE` via `periodSchedule`.
 */
export function periodStartsToMaterialize(input: {
  kind: PeriodKind;
  anchorSunday: Temporal.PlainDate | null;
  today: Temporal.PlainDate;
  horizonDays: number;
}): Temporal.PlainDate[] {
  const { kind, anchorSunday, today, horizonDays } = input;
  const last = today.add({ days: horizonDays });
  const out: Temporal.PlainDate[] = [];
  let date = today.add({ days: ((7 - weekdaySun0(today)) % 7) || 7 });
  if (kind === 'two_weekly' && anchorSunday === null) {
    // Raises CONFIGURATION_INCOMPLETE through the shared schedule check.
    periodSchedule({ startsOn: date, kind, anchorSunday, timeZone: PILOT_TIME_ZONE });
  }
  for (; Temporal.PlainDate.compare(date, last) <= 0; date = date.add({ days: 7 })) {
    if (kind === 'two_weekly') {
      const days = anchorSunday!.until(date, { largestUnit: 'days' }).days;
      if (((days % 14) + 14) % 14 !== 0) continue;
    }
    out.push(date);
  }
  return out;
}
