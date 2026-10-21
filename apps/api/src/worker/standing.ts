import { PILOT_TIME_ZONE, occurrenceRange } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { bookStandingOccurrence } from '../standing/occurrence.js';
import { withWorker, type WorkerClock, type WorkerDb } from './db.js';
import { failureCode } from './periods.js';

// The standing-series steps of the worker (plan 8, Task 5; D189, D190). `bookStandingOccurrences` books the occurrences
// that have become bookable (a series' provider now has a draft or locked week covering the date); `queueStandingHoursNotices`
// queues the trainer's notice for a booked occurrence that the branch hours no longer cover. Each occurrence is its own
// transaction, so one that throws rolls back alone and is retried by the next pass.

type DueRow = { slot_id: string; local_date: string; weekday: number; local_time: string; duration_minutes: number };

/**
 * Books every due (slot, date): an active series' live slot, on a date of an existing draft or published week of the
 * series' provider that falls on the slot's weekday, not before `books_from`, with no occurrence row and a start after
 * now. A date whose wall-clock time does not exist (spring gap) is still due: the booker records that skip. `scope`
 * limits the pass to one branch (tests share a database).
 */
export async function bookStandingOccurrences(
  db: WorkerDb,
  clock: WorkerClock,
  scope: { branchId?: string | undefined } = {},
): Promise<{ booked: number; skipped: number }> {
  const branchId = scope.branchId ?? null;
  const { now, due } = await withWorker(db, async (tx) => {
    const now = await clock(tx);
    // `ends_on` is exclusive; a retired slot, a stopped series and a settled date are not due. Periods are never archived,
    // so the scan starts at today's local date: a past date can no longer be booked and would be rescanned every pass.
    const today = now.toZonedDateTimeISO(PILOT_TIME_ZONE).toPlainDate().toString();
    const rows = await tx.execute<DueRow>(sql`
      select sl.id::text as slot_id, d.d::date::text as local_date, sl.weekday::int as weekday,
             to_char(sl.local_time, 'HH24:MI') as local_time, sl.duration_minutes::int as duration_minutes
      from app.standing_series s
      join app.standing_series_slots sl on sl.series_id = s.id and sl.retired_at is null
      join app.availability_periods p
        on p.provider_profile_id = s.provider_profile_id and p.organization_id = s.organization_id
       and p.branch_id = s.branch_id and p.state in ('draft', 'published_locked') and p.ends_on > ${today}::date
      cross join lateral generate_series(greatest(p.starts_on, s.books_from, ${today}::date)::timestamp, (p.ends_on - 1)::timestamp, interval '1 day') as d(d)
      where s.state = 'active' and (${branchId}::uuid is null or s.branch_id = ${branchId}::uuid)
        and extract(dow from d.d)::int = sl.weekday
        and not exists (select 1 from app.standing_occurrences o where o.slot_id = sl.id and o.local_date = d.d::date)
      order by d.d, sl.id`);
    return { now, due: [...rows] };
  });

  const result = { booked: 0, skipped: 0 };
  for (const row of due) {
    const date = Temporal.PlainDate.from(row.local_date);
    const range = occurrenceRange(
      date,
      { weekday: row.weekday, localTime: Temporal.PlainTime.from(row.local_time), durationMinutes: row.duration_minutes },
      PILOT_TIME_ZONE,
    );
    // The booker refuses an occurrence that has started (its SQL guard would raise), so it is never offered one.
    if (range.ok && Temporal.Instant.compare(range.startsAt, now) <= 0) continue;
    try {
      const outcome = await withWorker(db, async (tx) =>
        bookStandingOccurrence(tx, row.slot_id, date, { notifySkip: true, now: await clock(tx) }),
      );
      if (outcome.outcome === 'booked') result.booked += 1;
      else if (outcome.outcome === 'skipped') result.skipped += 1;
    } catch (err) {
      console.error(`worker standing occurrence failed: ${row.slot_id} ${row.local_date} ${failureCode(err, 'OCCURRENCE_ERROR')}`);
    }
  }
  return result;
}

/** Queues the out-of-hours notice for booked standing occurrences the hours no longer cover; returns how many are new. */
export async function queueStandingHoursNotices(db: WorkerDb): Promise<number> {
  return withWorker(db, async (tx) => {
    const rows = await tx.execute<{ n: number }>(sql`select app.worker_queue_standing_hours_notices() as n`);
    return rows[0]?.n ?? 0;
  });
}
