import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';

// The scan for standing occurrences that have become bookable (D189). The weekly worker and the series-save path
// (app_api) run this one query, so the two can never disagree about which (slot, date) pairs are due.

export type DueRow = { slot_id: string; local_date: string; weekday: number; local_time: string; duration_minutes: number };

/**
 * Every due (slot, date): an active series' live slot, on a date of an existing draft or published week of the series'
 * provider that falls on the slot's weekday, not before `books_from`, and not settled. `ends_on` is exclusive; a
 * retired slot and a stopped series are not due. A (series, date, local time) is settled once ANY occurrence of the
 * series has that date and a slot with that local time, on a live or a retired slot: an edit retires and re-inserts
 * every slot, so keying settlement on the slot id would rebook a date the trainer cancelled by hand and retry an
 * earlier skip. The only exception is an occurrence whose appointment is in `reopen` (what this very transaction's
 * cancelFuture cancelled), which the new slot at that time books again. A series whose trainer's access to the branch is off is not due (D499). Periods are never archived, so the scan starts
 * at `today` (the local date): a past date can no longer be booked and would be rescanned on every pass. `branchId` and
 * `seriesId` narrow the scan (the worker passes the first for tests, the save path the second). The caller still
 * leaves out an occurrence whose start is not after now. Rows come in date, then local time, then slot id order, so on
 * a day with one credit left the earlier session takes it.
 */
export async function findDueOccurrences(
  tx: Tx,
  scope: {
    today: string;
    branchId?: string | null | undefined;
    seriesId?: string | null | undefined;
    reopen?: readonly string[] | undefined;
  },
): Promise<DueRow[]> {
  const branchId = scope.branchId ?? null;
  const seriesId = scope.seriesId ?? null;
  const reopen = `{${(scope.reopen ?? []).join(',')}}`; // a uuid[] literal; appointment ids hold no commas or quotes
  const rows = await tx.execute<DueRow>(sql`
    select sl.id::text as slot_id, d.d::date::text as local_date, sl.weekday::int as weekday,
           to_char(sl.local_time, 'HH24:MI') as local_time, sl.duration_minutes::int as duration_minutes
    from app.standing_series s
    join app.standing_series_slots sl on sl.series_id = s.id and sl.retired_at is null
    join app.availability_periods p
      on p.provider_profile_id = s.provider_profile_id and p.organization_id = s.organization_id
     and p.branch_id = s.branch_id and p.state in ('draft', 'published_locked') and p.ends_on > ${scope.today}::date
    cross join lateral generate_series(greatest(p.starts_on, s.books_from, ${scope.today}::date)::timestamp, (p.ends_on - 1)::timestamp, interval '1 day') as d(d)
    where s.state = 'active' and (${branchId}::uuid is null or s.branch_id = ${branchId}::uuid)
      -- D499: nothing new for a trainer whose access to the branch is off; the dates stay unsettled, so they are due again
      -- (and booked, if still in the future) once access is back on
      and not exists (select 1 from app.staff_branch_access_off o where o.staff_id = s.trainer_staff_id and o.branch_id = s.branch_id)
      and (${seriesId}::uuid is null or s.id = ${seriesId}::uuid)
      and extract(dow from d.d)::int = sl.weekday
      and not exists (
        select 1 from app.standing_occurrences o
        join app.standing_series_slots o_sl on o_sl.id = o.slot_id
        where o.series_id = s.id and o.local_date = d.d::date and o_sl.local_time = sl.local_time
          and (o.appointment_id is null or o.appointment_id <> all (${reopen}::uuid[])))
    order by d.d, sl.local_time, sl.id`);
  return [...rows];
}
