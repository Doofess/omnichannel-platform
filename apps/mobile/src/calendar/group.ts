import type { Appointment } from '@omni/api-contract';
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
