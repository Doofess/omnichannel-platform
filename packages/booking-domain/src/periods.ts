import { Temporal } from 'temporal-polyfill';
import { DomainError } from './errors.js';
import { localInstant, weekdaySun0 } from './time.js';

/** Trainer periods are `weekly`; consultant periods are `weekly_ahead` and lock a week earlier (D183). */
export type PeriodKind = 'weekly' | 'weekly_ahead';

export function periodKindFor(providerKind: 'trainer' | 'consultant'): PeriodKind {
  return providerKind === 'trainer' ? 'weekly' : 'weekly_ahead';
}

/** How far ahead the worker creates draft periods (days). */
export const PERIOD_HORIZON_DAYS = 28;

const NOON = Temporal.PlainTime.from('12:00');
const SIX_PM = Temporal.PlainTime.from('18:00');

/** Period boundaries and deadlines (D113/D125/D126/D183), built from the local calendar. */
export function periodSchedule(input: {
  startsOn: Temporal.PlainDate;
  kind: PeriodKind;
  timeZone: string;
}): {
  startsOn: Temporal.PlainDate;
  endsOn: Temporal.PlainDate;
  locksAt: Temporal.Instant;
  lockReminderAt: Temporal.Instant;
} {
  const { startsOn, kind, timeZone } = input;
  if (weekdaySun0(startsOn) !== 0) {
    throw new DomainError('INVALID_REQUEST', 'period must start on a Sunday');
  }
  const lead = kind === 'weekly_ahead' ? 7 : 0;
  return {
    startsOn,
    endsOn: startsOn.add({ days: 7 }),
    locksAt: localInstant(startsOn.subtract({ days: 2 + lead }), NOON, timeZone),
    lockReminderAt: localInstant(startsOn.subtract({ days: 4 + lead }), SIX_PM, timeZone),
  };
}

export function isPeriodEditable(locksAt: Temporal.Instant, now: Temporal.Instant): boolean {
  return Temporal.Instant.compare(now, locksAt) < 0;
}

/** Period start Sundays the worker should create: Sundays strictly after `today`, up to `today + horizonDays` inclusive. */
export function periodStartsToMaterialize(input: {
  today: Temporal.PlainDate;
  horizonDays: number;
}): Temporal.PlainDate[] {
  const { today, horizonDays } = input;
  const last = today.add({ days: horizonDays });
  const out: Temporal.PlainDate[] = [];
  for (
    let date = today.add({ days: ((7 - weekdaySun0(today)) % 7) || 7 });
    Temporal.PlainDate.compare(date, last) <= 0;
    date = date.add({ days: 7 })
  ) {
    out.push(date);
  }
  return out;
}
