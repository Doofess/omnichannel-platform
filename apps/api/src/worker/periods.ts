import {
  DomainError,
  PERIOD_HORIZON_DAYS,
  PILOT_TIME_ZONE,
  effectiveDraftWindows,
  localDateOf,
  periodSchedule,
  periodStartsToMaterialize,
  publicationSnapshot,
  type PeriodKind,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { branchHours, overrideWindows, templateWindows } from '../booking/load.js';
import type { Tx } from '../db/client.js';
import { dbWorkerClock, withWorker, type WorkerClock, type WorkerDb } from './db.js';

// The period step of the worker (plan 5, Task 3; §4.4 steps 1-4, D106/D125/D139/D154). `materializePeriods` creates the
// draft periods ahead of time, with their Wednesday lock reminder jobs; `publishDuePeriods` publishes the drafts whose
// Friday 12:00 lock has passed. Publication is one transaction per period: the locks first (the same order as a
// booking), then the clock (X5), then the snapshot, then app.worker_publish_period, which does the writes.

const TS = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);

type ProfileRow = { id: string; organization_id: string; branch_id: string; provider_kind: 'trainer' | 'consultant' };

/**
 * `errors` are notes of a normal outcome (CONFIGURATION_INCOMPLETE); `failures` are error codes of branches whose
 * materialization threw, a step error for the runner.
 */
export type MaterializeResult = { periods: number; jobs: number; errors: string[]; failures: string[] };

/**
 * A code for a log line or a stored column, never a message: the SQLSTATE of a database error (drizzle wraps it, so the
 * cause is read too), or the code a worker function raised with RAISE ... MESSAGE = 'SOME_CODE' (SQLSTATE P0001), or the
 * code of a DomainError.
 */
export function failureCode(err: unknown, fallback = 'STEP_ERROR'): string {
  let e: unknown = err;
  for (let depth = 0; depth < 4 && e !== null && typeof e === 'object'; depth += 1) {
    const { code, message, cause } = e as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code)) {
      if (code === 'P0001' && typeof message === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(message)) return message;
      return code;
    }
    e = cause;
  }
  return fallback;
}

/**
 * Creates the missing draft periods of every bookable provider whose lock instant is still ahead, and a `provider_lock`
 * reminder job for every draft period without one. `opts.branchId` scopes the pass (tests share a database).
 * A branch without a consultant anchor gets trainer periods only and reports `CONFIGURATION_INCOMPLETE`.
 */
export async function materializePeriods(
  db: WorkerDb,
  clock: WorkerClock = dbWorkerClock,
  opts: { branchId?: string | undefined; horizonDays?: number | undefined } = {},
): Promise<MaterializeResult> {
  const horizonDays = opts.horizonDays ?? PERIOD_HORIZON_DAYS;
  const branchId = opts.branchId ?? null;
  const branches = await withWorker(db, async (tx) => {
    const rows = await tx.execute<{ organization_id: string; branch_id: string }>(sql`
      select organization_id::text as organization_id, branch_id::text as branch_id from app.branch_pilot_settings
      where (${branchId}::uuid is null or branch_id = ${branchId}::uuid) order by branch_id`);
    return [...rows];
  });

  const result: MaterializeResult = { periods: 0, jobs: 0, errors: [], failures: [] };
  for (const branch of branches) {
    try {
      const one = await withWorker(db, (tx) => materializeBranch(tx, branch.organization_id, branch.branch_id, clock, horizonDays));
      result.periods += one.periods;
      result.jobs += one.jobs;
      for (const e of one.errors) if (!result.errors.includes(e)) result.errors.push(e);
    } catch (e) {
      // a real exception is a step error (the runner reports it), not a note; only the code is kept
      const code = failureCode(e);
      if (!result.failures.includes(code)) result.failures.push(code);
    }
  }
  return result;
}

async function materializeBranch(
  tx: Tx,
  orgId: string,
  branchId: string,
  clock: WorkerClock,
  horizonDays: number,
): Promise<MaterializeResult> {
  const out: MaterializeResult = { periods: 0, jobs: 0, errors: [], failures: [] };
  const now = await clock(tx);
  const today = localDateOf(now, PILOT_TIME_ZONE);
  const settings = await tx.execute<{ anchor: string | null }>(sql`
    select consultant_anchor_sunday::text as anchor from app.branch_pilot_settings
    where organization_id = ${orgId}::uuid and branch_id = ${branchId}::uuid`);
  const anchor = settings[0]?.anchor ? Temporal.PlainDate.from(settings[0].anchor) : null;

  // The same predicate as selectStaffProviders (booking/load.ts): an active staff member with an enabled profile and a live
  // role grant of the profile's kind. Only columns the worker may read.
  const profiles = await tx.execute<ProfileRow>(sql`
    select pp.id::text as id, pp.organization_id::text as organization_id, pp.branch_id::text as branch_id, pp.provider_kind
    from app.provider_profiles pp join app.staff_members sm on sm.id = pp.staff_id
    where pp.branch_id = ${branchId}::uuid and pp.enabled and sm.state = 'active'
      and exists (select 1 from app.staff_role_grants g where g.staff_id = pp.staff_id and g.branch_id = pp.branch_id
                    and g.role = pp.provider_kind and g.revoked_at is null)
    order by pp.id`);

  for (const profile of profiles) {
    const kind: PeriodKind = profile.provider_kind === 'consultant' ? 'two_weekly' : 'weekly';
    let starts: Temporal.PlainDate[];
    try {
      starts = periodStartsToMaterialize({ kind, anchorSunday: anchor, today, horizonDays });
    } catch (e) {
      if (e instanceof DomainError && e.code === 'CONFIGURATION_INCOMPLETE') {
        if (!out.errors.includes(e.code)) out.errors.push(e.code);
        continue;
      }
      throw e;
    }
    for (const startsOn of starts) {
      const schedule = periodSchedule({ startsOn, kind, anchorSunday: anchor, timeZone: PILOT_TIME_ZONE });
      // a lock that has passed is the publisher's business, not a new draft
      if (Temporal.Instant.compare(schedule.locksAt, now) <= 0) continue;
      // No conflict target: DO NOTHING also absorbs the exclusion constraint (an overlapping period of the same provider).
      const inserted = await tx.execute<{ id: string }>(sql`
        insert into app.availability_periods
          (organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on, locks_at, lock_reminder_at)
        values (${orgId}::uuid, ${branchId}::uuid, ${profile.id}::uuid, ${kind}, ${schedule.startsOn.toString()}::date,
                ${schedule.endsOn.toString()}::date, ${schedule.locksAt.toString()}::timestamptz,
                ${schedule.lockReminderAt.toString()}::timestamptz)
        on conflict do nothing
        returning id::text as id`);
      out.periods += inserted.length;
    }
  }

  // One statement for every draft period of the branch that has no lock reminder job yet. A reminder time that has passed
  // is persisted as skipped, like a member reminder whose offset is past (§4.5).
  const jobs = await tx.execute<{ id: string }>(sql`
    insert into app.reminder_jobs
      (organization_id, branch_id, period_id, kind, nominal_due_at, deliver_after, state, reason_code)
    select p.organization_id, p.branch_id, p.id, 'provider_lock', p.lock_reminder_at, p.lock_reminder_at,
           case when p.lock_reminder_at < ${now.toString()}::timestamptz then 'skipped' else 'scheduled' end,
           case when p.lock_reminder_at < ${now.toString()}::timestamptz then 'offset_passed' end
    from app.availability_periods p
    where p.organization_id = ${orgId}::uuid and p.branch_id = ${branchId}::uuid and p.state = 'draft'
    on conflict (period_id, kind) do nothing
    returning id::text as id`);
  out.jobs = jobs.length;
  return out;
}

export type PublishResult = { published: number; failed: number };

type LockedPeriod = { state: string; version: string; locks_at: string };
type PeriodDetail = {
  organization_id: string;
  branch_id: string;
  provider_profile_id: string;
  starts_on: string;
  ends_on: string;
  override_mode: 'inherit' | 'replace';
};

/**
 * One pass over the draft periods whose lock instant has passed, oldest lock first. `clock` is read inside each period's
 * transaction after its locks (X5). `runId` names the pass for logs. A period whose transaction throws stays a due draft:
 * the failure is logged by period id and error code, recorded in app.period_publish_failures (in a transaction of its
 * own, the failed one rolled back) and the period is skipped until its retry_after, min(2^attempts minutes, 1 hour), so
 * a few periods that always fail cannot occupy the whole candidate limit.
 */
export async function publishDuePeriods(
  db: WorkerDb,
  clock: WorkerClock = dbWorkerClock,
  _runId = '',
  limit = 50,
  opts: { branchId?: string | undefined } = {},
): Promise<PublishResult> {
  const candidates = await withWorker(db, async (tx) => {
    const now = await clock(tx);
    const rows = await tx.execute<{ id: string }>(sql`
      select p.id::text as id from app.availability_periods p
      where p.state = 'draft' and p.locks_at <= ${now.toString()}::timestamptz
        and (${opts.branchId ?? null}::uuid is null or p.branch_id = ${opts.branchId ?? null}::uuid)
        and not exists (select 1 from app.period_publish_failures f
                        where f.period_id = p.id and f.retry_after > ${now.toString()}::timestamptz)
      order by p.locks_at, p.id limit ${limit}`);
    return rows.map((r) => r.id);
  });

  const result: PublishResult = { published: 0, failed: 0 };
  for (const id of candidates) {
    try {
      if (await withWorker(db, (tx) => publishOne(tx, id, clock))) result.published += 1;
    } catch (err) {
      result.failed += 1;
      const code = failureCode(err, 'PUBLISH_ERROR');
      console.error(`worker period publish failed: ${id} ${code}`);
      await withWorker(db, (tx) => recordFailure(tx, id, code, clock)).catch(() => undefined); // the next pass retries anyway
    }
  }
  return result;
}

/** Upserts the failure row: attempts + 1 and the next try after min(2^attempts minutes, 1 hour). */
async function recordFailure(tx: Tx, id: string, code: string, clock: WorkerClock): Promise<void> {
  const now = (await clock(tx)).toString();
  await tx.execute(sql`
    insert into app.period_publish_failures as f
      (organization_id, branch_id, period_id, attempts, last_error_code, last_failed_at, retry_after)
    select p.organization_id, p.branch_id, p.id, 1, ${code}, ${now}::timestamptz,
           ${now}::timestamptz + interval '2 minutes'
    from app.availability_periods p where p.id = ${id}::uuid
    on conflict (period_id) do update
      set attempts = f.attempts + 1, last_error_code = excluded.last_error_code, last_failed_at = excluded.last_failed_at,
          retry_after = excluded.last_failed_at + least(power(2, f.attempts + 1), 60) * interval '1 minute'`);
}

/** Locks, snapshots and publishes one period; false when another pass got there first or the lock is not yet due. */
async function publishOne(tx: Tx, id: string, clock: WorkerClock): Promise<boolean> {
  // 1. the guard row and the period, in the booking lock order
  const locked = await tx.execute<LockedPeriod>(sql`
    select state, version::text as version, to_char(locks_at at time zone 'UTC', ${TS}) as locks_at
    from app.worker_lock_period(${id}::uuid)`);
  const period = locked[0];
  if (period === undefined || period.state !== 'draft') return false;
  // 2. the clock, after the locks: time spent waiting for them counts
  const now = await clock(tx);
  if (Temporal.Instant.compare(now, Temporal.Instant.from(period.locks_at)) < 0) return false;

  // 3. the inputs, committed as of now; a booking that held the period lock has committed and is visible
  const detail = (
    await tx.execute<PeriodDetail>(sql`
      select organization_id::text as organization_id, branch_id::text as branch_id,
             provider_profile_id::text as provider_profile_id, starts_on::text as starts_on, ends_on::text as ends_on,
             override_mode
      from app.availability_periods where id = ${id}::uuid`)
  )[0]!;
  const startsOn = Temporal.PlainDate.from(detail.starts_on);
  const endsOn = Temporal.PlainDate.from(detail.ends_on);
  const hours = await branchHours(tx, detail.branch_id, startsOn, endsOn.subtract({ days: 1 }));
  const drafts = effectiveDraftWindows({
    period: { id, version: Number(period.version), startsOn, endsOn, overrideMode: detail.override_mode },
    templateWindows: await templateWindows(tx, detail.provider_profile_id),
    overrideWindows: detail.override_mode === 'replace' ? await overrideWindows(tx, id) : [],
    regular: hours.regular,
    specials: hours.specials,
    timeZone: PILOT_TIME_ZONE,
  });
  const bookedRows = await tx.execute<{ starts_at: string; ends_at: string }>(sql`
    select to_char(starts_at at time zone 'UTC', ${TS}) as starts_at, to_char(ends_at at time zone 'UTC', ${TS}) as ends_at
    from app.appointments where availability_period_id = ${id}::uuid and status = 'confirmed'`);
  const booked = bookedRows.map((r) => ({
    startsAt: Temporal.Instant.from(r.starts_at),
    endsAt: Temporal.Instant.from(r.ends_at),
  }));

  // 4. the snapshot (D154: booked intervals stay), then the one definer function that writes it
  const windows = publicationSnapshot(drafts, booked).map((w) => ({
    starts_at: w.startsAt.toString(),
    ends_at: w.endsAt.toString(),
  }));
  await tx.execute(sql`
    select app.worker_publish_period(${id}::uuid, ${period.version}::bigint, ${JSON.stringify(windows)}::text::jsonb)`);
  return true;
}
