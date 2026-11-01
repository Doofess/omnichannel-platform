import { Temporal } from 'temporal-polyfill';
import type { PlainDate } from './time.js';

export type PlainYearMonth = Temporal.PlainYearMonth;

/** The weeks (Sunday to Saturday) that cover a month, as lists of seven dates; the neighbouring months' days fill the ends. */
export function weeksOfMonth(year: number, month: number): PlainDate[][] {
  const first = Temporal.PlainDate.from({ year, month, day: 1 });
  const last = first.add({ months: 1 }).subtract({ days: 1 });
  const start = first.subtract({ days: first.dayOfWeek % 7 });
  const end = last.add({ days: 6 - (last.dayOfWeek % 7) });
  const count = start.until(end, { largestUnit: 'days' }).days + 1;
  const days = Array.from({ length: count }, (_, i) => start.add({ days: i }));
  return Array.from({ length: count / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
}
