import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { formatTime } from '@omni/client-core';

const MARK_MS = 5 * 60_000;
export const TOUR_MINUTES = 10;

/** The 5-minute mark at or before now, as an instant (`currentTourMark` of the server: a walk-in at 10:07 is 10:05). */
export const currentMark = (): Temporal.Instant => Temporal.Instant.fromEpochMilliseconds(Math.floor(Date.now() / MARK_MS) * MARK_MS);

/** The instant of a local date (`YYYY-MM-DD`) and time (`HH:MM`) in Asia/Jerusalem; null when either is not filled in. */
export function startOf(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  try {
    return Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(PILOT_TIME_ZONE).toInstant().toString();
  } catch {
    return null;
  }
}

/** The tour's end for a start. */
export const endOf = (startsAt: string): string => Temporal.Instant.from(startsAt).add({ minutes: TOUR_MINUTES }).toString();

/** The Jerusalem date (`YYYY-MM-DD`) and time (`HH:MM`) of an instant. */
export const dateOf = (iso: string): string => Temporal.Instant.from(iso).toZonedDateTimeISO(PILOT_TIME_ZONE).toPlainDate().toString();
export const timeOf = (iso: string): string => formatTime(iso);
