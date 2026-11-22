import { PILOT_TIME_ZONE, occurrenceRange } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { findDueOccurrences } from '../standing/due.js';
import { bookStandingOccurrence } from '../standing/occurrence.js';
import { withWorker, type WorkerClock, type WorkerDb } from './db.js';
import { failureCode } from './periods.js';

// The standing-series steps of the worker (plan 8, Task 5; D189, D190). `bookStandingOccurrences` books the occurrences
// that have become bookable (a series' provider now has a draft or locked week covering the date); `queueStandingHoursNotices`
// queues the trainer's notice for a booked occurrence that the branch hours no longer cover. Each occurrence is its own
// transaction, so one that throws rolls back alone and is retried by the next pass.

/**
 * Books every due (slot, date): an active series' live slot, on a date of an existing draft or published week of the
 * series' provider that falls on the slot's weekday, not before `books_from`, with no occurrence row and a start after
 * now. A date whose wall-clock time does not exist (spring gap) is still due: the booker records that skip. An
 * occurrence that throws is counted in `failed` (the runner reports it as a step error). `scope` limits the pass to
 * one branch (tests share a database).
 */
export async function bookStandingOccurrences(
  db: WorkerDb,
  clock: WorkerClock,
  scope: { branchId?: string | undefined } = {},
): Promise<{ booked: number; skipped: number; failed: number }> {
  const branchId = scope.branchId ?? null;
  const { now, due } = await withWorker(db, async (tx) => {
    const now = await clock(tx);
    const today = now.toZonedDateTimeISO(PILOT_TIME_ZONE).toPlainDate().toString();
    const rows = await findDueOccurrences(tx, { today, branchId });
    return { now, due: rows };
  });

  const result = { booked: 0, skipped: 0, failed: 0 };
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
      // D499: the trainer's access was switched off after the scan. The date stays unsettled and is due again once access is back on.
      if (failureCode(err, 'OCCURRENCE_ERROR') === 'PROVIDER_ACCESS_OFF') continue;
      result.failed += 1;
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
