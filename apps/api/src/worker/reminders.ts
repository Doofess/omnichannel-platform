import { randomUUID } from 'node:crypto';
import { reminderVerdict, type AppointmentKind } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';
import { dbWorkerClock, withWorker, type WorkerClock, type WorkerDb } from './db.js';

// The reminder emitter (plan 4, Task 4; §2.5, §4.5, X3-X5, D127, D174). Each due job is claimed in its own transaction with
// FOR UPDATE SKIP LOCKED, the appointment is share-locked and reloaded, the verdict is applied, and the job takes its
// final state in that same transaction: a crash rolls all of it back and the job stays `scheduled`. There are no lease
// columns in use for jobs. The `reminder.due` handler (handlers.ts) fans the event out to the member and the provider.

export type LockedAppointment = {
  memberId: string;
  /** A couples session's second member. */
  partnerMemberId: string | null;
  providerStaffId: string;
  kind: AppointmentKind;
  status: 'confirmed' | 'cancelled';
  version: number;
  startsAt: Temporal.Instant;
};

type AppointmentRow = {
  member_id: string;
  partner_member_id: string | null;
  provider_staff_id: string;
  kind: AppointmentKind;
  status: 'confirmed' | 'cancelled';
  version: number;
  starts_at: string;
};

const TS = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);

/** X4: takes the appointment FOR SHARE (moves and cancels take it FOR UPDATE), then reads its current state. */
export async function lockAndLoadAppointment(tx: Tx, id: string): Promise<LockedAppointment | null> {
  await tx.execute(sql`select app.worker_lock_appointment(${id}::uuid)`);
  const rows = await tx.execute<AppointmentRow>(sql`
    select member_id::text as member_id, partner_member_id::text as partner_member_id, provider_staff_id::text as provider_staff_id, kind, status, version::int as version,
           to_char(starts_at at time zone 'UTC', ${TS}) as starts_at
    from app.appointments where id = ${id}::uuid`);
  const r = rows[0];
  if (r === undefined) return null;
  return {
    memberId: r.member_id,
    partnerMemberId: r.partner_member_id,
    providerStaffId: r.provider_staff_id,
    kind: r.kind,
    status: r.status,
    version: r.version,
    startsAt: Temporal.Instant.from(r.starts_at),
  };
}

type JobRow = {
  id: string;
  organization_id: string;
  branch_id: string;
  appointment_id: string;
  appointment_version: number;
  kind: string;
  deliver_after: string;
  period_id: string | null;
};

export type EmitResult = { emitted: number; obsolete: number; dropped: number; failed: number };
type Outcome = 'emitted' | 'obsolete' | 'dropped' | 'skipped';

/**
 * Plan 5, Task 4: the Wednesday 18:00 reminder to a provider to finish their availability. The period is taken like the
 * publisher takes it (branch settings FOR SHARE, then the period FOR UPDATE) and the clock is read after that (X5): a
 * period that is no longer a draft, or whose lock instant has been reached, makes the reminder obsolete.
 */
async function settleProviderLock(tx: Tx, job: JobRow, clock: WorkerClock): Promise<Outcome> {
  if (job.period_id === null) {
    await tx.execute(sql`update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded' where id = ${job.id}::uuid`);
    return 'obsolete';
  }
  const periods = await tx.execute<{ state: string; version: string; locks_at: string }>(sql`
    select state, version::text as version, to_char(locks_at at time zone 'UTC', ${TS}) as locks_at
    from app.worker_lock_period(${job.period_id}::uuid)`);
  const now = await clock(tx);
  if (Temporal.Instant.compare(Temporal.Instant.from(job.deliver_after), now) > 0) return 'skipped'; // still held
  const period = periods[0];
  if (period === undefined) {
    await tx.execute(sql`update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded' where id = ${job.id}::uuid`);
    return 'obsolete';
  }
  if (period.state !== 'draft' || Temporal.Instant.compare(now, Temporal.Instant.from(period.locks_at)) >= 0) {
    await tx.execute(sql`update app.reminder_jobs set state = 'obsolete', reason_code = 'locked' where id = ${job.id}::uuid`);
    return 'obsolete';
  }

  const dedupKey = `reminder:period:${job.period_id}:provider_lock`;
  const payload = { job_id: job.id, period_id: job.period_id, kind: 'provider_lock' };
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${job.organization_id}::uuid, ${job.branch_id}::uuid, 'availability_period',
            ${job.period_id}::uuid, ${period.version}::bigint, 'reminder.due', 1,
            ${JSON.stringify(payload)}::text::jsonb, ${dedupKey}, ${now.toString()}::timestamptz, ${now.toString()}::timestamptz)
    on conflict (organization_id, branch_id, dedup_key) do nothing
    returning id::text as id`);
  let eventId = inserted[0]?.id;
  if (eventId === undefined) {
    const existing = await tx.execute<{ id: string }>(sql`
      select id::text as id from app.outbox_events
      where organization_id = ${job.organization_id}::uuid and branch_id = ${job.branch_id}::uuid and dedup_key = ${dedupKey}`);
    eventId = existing[0]!.id;
  }
  await tx.execute(sql`update app.reminder_jobs set state = 'emitted', emitted_event_id = ${eventId}::uuid where id = ${job.id}::uuid`);
  return 'emitted';
}

/** Claims, judges and settles one job in one transaction. */
async function settle(tx: Tx, id: string, clock: WorkerClock): Promise<Outcome> {
  const jobs = await tx.execute<JobRow>(sql`
    select id::text as id, organization_id::text as organization_id, branch_id::text as branch_id,
           appointment_id::text as appointment_id, appointment_version::int as appointment_version, kind,
           to_char(deliver_after at time zone 'UTC', ${TS}) as deliver_after, period_id::text as period_id
    from app.reminder_jobs where id = ${id}::uuid and state = 'scheduled' for update skip locked`);
  const job = jobs[0];
  if (job === undefined) return 'skipped'; // another emitter holds it, or it is already settled
  if (job.kind === 'provider_lock') return settleProviderLock(tx, job, clock);
  const appt = await lockAndLoadAppointment(tx, job.appointment_id);
  const now = await clock(tx); // after both locks: time spent waiting for them counts (X5)
  const deliverAfter = Temporal.Instant.from(job.deliver_after);
  if (Temporal.Instant.compare(deliverAfter, now) > 0) return 'skipped'; // still held (D174)

  if (appt === null) {
    await tx.execute(sql`update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded' where id = ${job.id}::uuid`);
    return 'obsolete';
  }
  const verdict = reminderVerdict({ deliverAfter, appointmentVersion: job.appointment_version }, appt, now);
  if (verdict === 'obsolete') {
    const reason = appt.status === 'cancelled' ? 'cancelled' : 'superseded';
    await tx.execute(sql`update app.reminder_jobs set state = 'obsolete', reason_code = ${reason} where id = ${job.id}::uuid`);
    return 'obsolete';
  }
  if (verdict === 'drop_late') {
    await tx.execute(sql`update app.reminder_jobs set state = 'dropped', reason_code = 'late_at_start' where id = ${job.id}::uuid`);
    return 'dropped';
  }

  const dedupKey = `reminder:${job.appointment_id}:${job.appointment_version}:${job.kind}`;
  const payload = {
    job_id: job.id,
    appointment_id: job.appointment_id,
    appointment_version: job.appointment_version,
    kind: job.kind,
  };
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${job.organization_id}::uuid, ${job.branch_id}::uuid, 'appointment',
            ${job.appointment_id}::uuid, ${job.appointment_version}::int, 'reminder.due', 1,
            ${JSON.stringify(payload)}::text::jsonb, ${dedupKey}, ${now.toString()}::timestamptz, ${now.toString()}::timestamptz)
    on conflict (organization_id, branch_id, dedup_key) do nothing
    returning id::text as id`);
  let eventId = inserted[0]?.id;
  if (eventId === undefined) {
    // the key is taken (a lost commit elsewhere): the job points at the event that already exists
    const existing = await tx.execute<{ id: string }>(sql`
      select id::text as id from app.outbox_events
      where organization_id = ${job.organization_id}::uuid and branch_id = ${job.branch_id}::uuid and dedup_key = ${dedupKey}`);
    eventId = existing[0]!.id;
  }
  await tx.execute(sql`
    update app.reminder_jobs set state = 'emitted', emitted_event_id = ${eventId}::uuid where id = ${job.id}::uuid`);
  return 'emitted';
}

/**
 * One pass over due reminder jobs. `clock` is read inside each job's transaction after its locks (X5). `runId` names the
 * pass for logs; jobs keep no lease. `opts.branchId` scopes the pass (tests share a database with other files). A job
 * whose transaction throws stays `scheduled` and is tried again by the next pass.
 */
export async function emitDueReminders(
  db: WorkerDb,
  clock: WorkerClock = dbWorkerClock,
  _runId = '',
  limit = 50,
  opts: { branchId?: string | undefined } = {},
): Promise<EmitResult> {
  const candidates = await withWorker(db, async (tx) => {
    const now = await clock(tx);
    const rows = await tx.execute<{ id: string }>(sql`
      select id::text as id from app.reminder_jobs
      where state = 'scheduled' and deliver_after <= ${now.toString()}::timestamptz
        and (${opts.branchId ?? null}::uuid is null or branch_id = ${opts.branchId ?? null}::uuid)
      order by deliver_after, id limit ${limit}`);
    return rows.map((r) => r.id);
  });

  const result: EmitResult = { emitted: 0, obsolete: 0, dropped: 0, failed: 0 };
  for (const id of candidates) {
    try {
      const outcome = await withWorker(db, (tx) => settle(tx, id, clock));
      if (outcome !== 'skipped') result[outcome] += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}
