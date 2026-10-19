import { Temporal } from 'temporal-polyfill';
import { DomainError } from './errors.js';

export const PILOT_TIME_ZONE = 'Asia/Jerusalem';

/** Local wall time to instant. Nonexistent and ambiguous wall times are rejected, never shifted. */
export function localInstant(
  date: Temporal.PlainDate,
  time: Temporal.PlainTime,
  timeZone: string,
): Temporal.Instant {
  const local = date.toPlainDateTime(time);
  try {
    const earlier = local.toZonedDateTime(timeZone, { disambiguation: 'earlier' });
    const later = local.toZonedDateTime(timeZone, { disambiguation: 'later' });
    if (!earlier.toInstant().equals(later.toInstant())) {
      throw new DomainError('INVALID_LOCAL_TIME', `ambiguous local time ${local.toString()} in ${timeZone}`);
    }
    // 'reject' also throws for a nonexistent (skipped) wall time.
    return local.toZonedDateTime(timeZone, { disambiguation: 'reject' }).toInstant();
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw new DomainError('INVALID_LOCAL_TIME', `invalid local time ${local.toString()} in ${timeZone}`);
  }
}

export function localDateOf(instant: Temporal.Instant, timeZone: string): Temporal.PlainDate {
  return instant.toZonedDateTimeISO(timeZone).toPlainDate();
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdaySun0(date: Temporal.PlainDate): number {
  return date.dayOfWeek % 7;
}
