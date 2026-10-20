import { DomainError, PILOT_TIME_ZONE, localDateOf, type Window } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';
import { assembleWindows } from './assemble.js';
import { periodsOverlapping, publishedWindows, type PeriodRow } from './load.js';

// The containment rule shared by booking and moving: the target range must lie inside one candidate window of the
// provider, assembled exactly as GET /availability offers it (published windows clipped to the branch hours, plus the
// effective draft windows for staff). The periods that overlap the range are locked FOR SHARE first (X2-X4).

export async function lockScope(tx: Tx, memberId: string, providerStaffId: string, periodId: string | null): Promise<void> {
  await tx.execute(sql`select app.lock_booking_scope(${memberId}::uuid, ${providerStaffId}::uuid, ${periodId}::uuid)`);
}

/**
 * The window of `providerStaffId` that contains [startsAt, endsAt), or a DomainError: PERIOD_UNPUBLISHED when no period
 * (`requirePublished`: no published period) covers the range, OUTSIDE_BRANCH_HOURS when a published window covers it
 * but the current branch hours clip it away (D153), OUTSIDE_AVAILABILITY otherwise.
 */
export async function containingWindow(
  tx: Tx,
  a: {
    branchId: string;
    memberId: string;
    providerStaffId: string;
    profileId: string;
    startsAt: Temporal.Instant;
    endsAt: Temporal.Instant;
    includeDrafts: boolean;
    requirePublished: boolean;
  },
): Promise<Window> {
  const fromDate = localDateOf(a.startsAt, PILOT_TIME_ZONE);
  const toDate = localDateOf(a.endsAt.subtract({ nanoseconds: 1 }), PILOT_TIME_ZONE);
  let periods: PeriodRow[] = await periodsOverlapping(tx, a.branchId, a.profileId, fromDate, toDate);
  if (periods.length > 0) {
    for (const p of periods) await lockScope(tx, a.memberId, a.providerStaffId, p.id);
    periods = await periodsOverlapping(tx, a.branchId, a.profileId, fromDate, toDate); // a publication may have landed meanwhile
  }
  const published = periods.filter((p) => p.state === 'published_locked');
  if (a.requirePublished ? published.length === 0 : periods.length === 0) throw new DomainError('PERIOD_UNPUBLISHED');
  const windows: Window[] = await assembleWindows(tx, {
    branchId: a.branchId,
    providerStaffId: a.providerStaffId,
    profileId: a.profileId,
    periods,
    from: a.startsAt,
    to: a.endsAt,
    fromDate,
    toDateInclusive: toDate,
    includeDrafts: a.includeDrafts,
  });
  const window = windows.find(
    (w) => Temporal.Instant.compare(w.startsAt, a.startsAt) <= 0 && Temporal.Instant.compare(w.endsAt, a.endsAt) >= 0,
  );
  if (window !== undefined) return window;
  // A published window that covers the range but is clipped away by the current branch hours (D153) is reported
  // as the branch-hours failure it is (the SQL guard's code).
  const raw = await publishedWindows(tx, a.branchId, a.providerStaffId, a.startsAt, a.endsAt);
  const covered = raw.some(
    (w) => Temporal.Instant.compare(w.startsAt, a.startsAt) <= 0 && Temporal.Instant.compare(w.endsAt, a.endsAt) >= 0,
  );
  throw new DomainError(covered ? 'OUTSIDE_BRANCH_HOURS' : 'OUTSIDE_AVAILABILITY');
}
