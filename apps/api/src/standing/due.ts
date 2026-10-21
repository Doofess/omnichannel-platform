import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';

// The scan for standing occurrences that have become bookable (D189). The weekly worker and the series-save path
// (app_api) run this one query, so the two can never disagree about which (slot, date) pairs are due.

export type DueRow = { slot_id: string; local_date: string; weekday: number; local_time: string; duration_minutes: number };

/**
 * Every due (slot, date): an active series' live slot, on a date of an existing draft or published week of the series'
 * provider that falls on the slot's weekday, not before `books_from`, with no occurrence row. `ends_on` is exclusive; a
 * retired slot, a stopped series and a settled date are not due. Periods are never archived, so the scan starts at
 * `today` (the local date): a past date can no longer be booked and would be rescanned on every pass. `branchId` and
 * `seriesId` narrow the scan (the worker passes the first for tests, the save path the second). The caller still
 * leaves out an occurrence whose start is not after now. Rows come in date, then local time, then slot id order, so on
 * a day with one credit left the earlier session takes it.
 */
export async function findDueOccurrences(
  tx: Tx,
  scope: { today: string; branchId?: string | null | undefined; seriesId?: string | null | undefined },
): Promise<DueRow[]> {
  const branchId = scope.branchId ?? null;
  const seriesId = scope.seriesId ?? null;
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
      and (${seriesId}::uuid is null or s.id = ${seriesId}::uuid)
      and extract(dow from d.d)::int = sl.weekday
      and not exists (select 1 from app.standing_occurrences o where o.slot_id = sl.id and o.local_date = d.d::date)
    order by d.d, sl.local_time, sl.id`);
  return [...rows];
}
