import { PILOT_TIME_ZONE } from '@omni/booking-domain';
import { t } from '@omni/strings';
import { Temporal } from 'temporal-polyfill';

// Every instant is read and bucketed in Asia/Jerusalem through Temporal wall-clock fields, never the device zone.

export type PlainDate = Temporal.PlainDate;

const pad = (n: number) => String(n).padStart(2, '0');

function wall(iso: string): Temporal.PlainDateTime {
  return Temporal.Instant.from(iso).toZonedDateTimeISO(PILOT_TIME_ZONE).toPlainDateTime();
}

export function todayLocal(now: Temporal.Instant = Temporal.Now.instant()): PlainDate {
  return now.toZonedDateTimeISO(PILOT_TIME_ZONE).toPlainDate();
}

export function localDate(iso: string): PlainDate {
  return wall(iso).toPlainDate();
}

/** The seven dates of the week containing `d`, from Sunday. */
export function weekOf(d: PlainDate): PlainDate[] {
  const sunday = d.subtract({ days: d.dayOfWeek % 7 });
  return Array.from({ length: 7 }, (_, i) => sunday.add({ days: i }));
}

export function addDays(d: PlainDate, n: number): PlainDate {
  return d.add({ days: n });
}

function midnight(d: PlainDate): string {
  return d.toZonedDateTime(PILOT_TIME_ZONE).toInstant().toString();
}

/** Local midnight to the next local midnight, as instants. */
export function dayRange(d: PlainDate): { from: string; to: string } {
  return { from: midnight(d), to: midnight(d.add({ days: 1 })) };
}

export function rangeOf(first: PlainDate, lastInclusive: PlainDate): { from: string; to: string } {
  return { from: midnight(first), to: midnight(lastInclusive.add({ days: 1 })) };
}

/** Minutes since local 00:00 of `d` by wall clock; negative before it and above 1440 after it. */
export function minutesFromDayStart(iso: string, d: PlainDate): number {
  return wall(iso).since(d.toPlainDateTime(), { largestUnit: 'hour' }).total({ unit: 'minute' });
}

export function formatTime(iso: string): string {
  const w = wall(iso);
  return `${pad(w.hour)}:${pad(w.minute)}`;
}

export function formatDayHeader(d: PlainDate, lang: 'he' | 'en'): string {
  const weekday = t(`appointments.weekdayShort.${d.dayOfWeek % 7}` as 'appointments.weekdayShort.0', {
    lang,
    form: 'slash',
  });
  return `${weekday}, ${d.day}.${d.month}`;
}

export function formatRange(startIso: string, endIso: string): string {
  return `${formatTime(startIso)}–${formatTime(endIso)}`;
}
