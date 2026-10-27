import type { Appointment } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';
import { localDate, type PlainDate } from '../appointments/time';

/** Appointments grouped by their local (Asia/Jerusalem) start date, in the order given. */
export function groupByDay(appts: readonly Appointment[]): { day: PlainDate; items: Appointment[] }[] {
  const groups: { day: PlainDate; items: Appointment[] }[] = [];
  for (const a of appts) {
    const day = localDate(a.starts_at);
    const last = groups[groups.length - 1];
    if (last && last.day.equals(day)) last.items.push(a);
    else groups.push({ day, items: [a] });
  }
  return groups;
}

/**
 * The first and last day of the groups as `YYYY-MM-DD`, at most `maxDays` long counted back from the last (the
 * observances route takes 400), or null when there are none.
 */
export function groupSpan(groups: readonly { day: PlainDate }[], maxDays = 400): { from: string; to: string } | null {
  if (groups.length === 0) return null;
  const days = groups.map((g) => g.day.toString()).sort();
  const to = days[days.length - 1]!;
  const floor = Temporal.PlainDate.from(to).subtract({ days: maxDays - 1 }).toString();
  return { from: days[0]! < floor ? floor : days[0]!, to };
}
