import { Temporal } from 'temporal-polyfill';
import { localDateOf, weekdaySun0 } from './time.js';

export type LocalWindow = { start: Temporal.PlainTime; end: Temporal.PlainTime };
export type RegularHoursRow = { weekday: number } & LocalWindow;
export type SpecialDate = { date: Temporal.PlainDate; closed: boolean; windows: LocalWindow[] };

/** A special date replaces the regular hours of that date; a closed one has no windows (D150/D151). */
export function effectiveWindows(
  date: Temporal.PlainDate,
  regular: readonly RegularHoursRow[],
  specials: readonly SpecialDate[],
): LocalWindow[] {
  const special = specials.find((s) => s.date.equals(date));
  const windows: LocalWindow[] = special
    ? special.closed
      ? []
      : special.windows.map((w) => ({ start: w.start, end: w.end }))
    : regular.filter((r) => r.weekday === weekdaySun0(date)).map((r) => ({ start: r.start, end: r.end }));
  return windows.sort((a, b) => Temporal.PlainTime.compare(a.start, b.start));
}

/** The whole [start,end) must lie inside one effective window of the start's local date (D153). */
export function fitsBranchHours(
  startsAt: Temporal.Instant,
  endsAt: Temporal.Instant,
  regular: readonly RegularHoursRow[],
  specials: readonly SpecialDate[],
  timeZone: string,
): boolean {
  const start = startsAt.toZonedDateTimeISO(timeZone);
  const end = endsAt.toZonedDateTimeISO(timeZone);
  const startDate = localDateOf(startsAt, timeZone);
  if (!localDateOf(endsAt, timeZone).equals(startDate)) return false;
  const localStart = start.toPlainTime();
  const localEnd = end.toPlainTime();
  return effectiveWindows(startDate, regular, specials).some(
    (w) =>
      Temporal.PlainTime.compare(w.start, localStart) <= 0 && Temporal.PlainTime.compare(localEnd, w.end) <= 0,
  );
}

export function isOutsideBranchHours(
  startsAt: Temporal.Instant,
  endsAt: Temporal.Instant,
  regular: readonly RegularHoursRow[],
  specials: readonly SpecialDate[],
  timeZone: string,
): boolean {
  return !fitsBranchHours(startsAt, endsAt, regular, specials, timeZone);
}
