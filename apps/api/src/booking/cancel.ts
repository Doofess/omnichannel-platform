import { DomainError, assertCan, type Actor, type ApptFacts } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { getAppointment, loadViewer, type AppointmentRow, type Viewer } from './load.js';

// POST /appointments/{id}/cancel (plan 3, Task 6; spec 4.2). One transaction, in this order (X13): the member scope
// lock, the appointment row lock, assertCan, the version check, the cancel itself, THEN the reversal (package used - 1
// and a `return` ledger row, or an `override_return`), the cancelled event, the outbox event and, for a manager
// correcting after the start (D141), an audit_log row. The database refuses a `return` row unless the appointment is
// already cancelled with cancel_return_credit = true, which is why the cancel comes first.

export type CancelBody = {
  expected_version: number;
  confirmed: true;
  reason: string;
  return_credit?: boolean | undefined;
};

function invalid(field: string, message: string): never {
  throw new InvalidRequestError([{ field, message }]);
}

function check(row: AppointmentRow, viewer: Viewer, now: Temporal.Instant): void {
  const actor: Actor = {
    role: viewer.role,
    staffId: viewer.staffId,
    memberId: viewer.memberId,
    trainsMember: row.trains_member,
  };
  const appt: ApptFacts = {
    kind: row.kind,
    providerStaffId: row.provider_staff_id,
    memberId: row.member_id,
    status: row.status,
    startsAt: Temporal.Instant.from(row.starts_at),
  };
  assertCan('cancel', actor, appt, now);
}

/**
 * Cancels one appointment as `actor`. Throws DomainError (business rules) or the raw database error (the caller maps
 * it). The response row is read back after the writes, with the same RLS-scoped read as the other endpoints.
 */
export async function cancelAppointment(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: CancelBody,
  now: Temporal.Instant,
  clock: () => Promise<Temporal.Instant>,
  operationId: string,
): Promise<AppointmentRow> {
  const orgId = actor.orgId;
  const branchId = actor.branchId;
  if (orgId === undefined || branchId === undefined) throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);

  // ---- an unlocked read finds the member and provider to lock; a refusal here tells nothing the locked check would not
  const first = await getAppointment(tx, id, now);
  if (first === undefined) throw new DomainError('NOT_FOUND');
  check(first, viewer, now);

  await tx.execute(
    sql`select app.lock_booking_scope(${first.member_id}::uuid, ${first.provider_staff_id}::uuid, null::uuid)`,
  );
  const locked = await tx.execute<{ id: string }>(
    sql`select a.id::text as id from app.appointments a where a.id = ${id}::uuid for update`,
  );
  if (locked[0] === undefined) throw new DomainError('FORBIDDEN');

  // ---- everything below reads the row as it is now, under both locks
  const row = await getAppointment(tx, id, now);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  const lockedNow = await clock(); // after the locks: time that passed while waiting for them counts (D141)
  check(row, viewer, lockedNow);

  const isTrainerSession = row.kind === 'trainer_session';
  if (!isTrainerSession && body.return_credit !== undefined) {
    invalid('return_credit', 'Not allowed for a consultant meeting.');
  }
  if (isTrainerSession && body.return_credit === undefined) {
    invalid('return_credit', 'Required for a trainer session.');
  }
  if (body.expected_version !== row.version) throw new VersionConflictError(row.version);

  // ---- how the session was funded
  let consume: { id: string; package_id: string | null; override_id: string | null } | undefined;
  if (isTrainerSession) {
    const found = await tx.execute<{ id: string; package_id: string | null; override_id: string | null }>(sql`
      select l.id::text as id, l.package_id::text as package_id, l.override_id::text as override_id
      from app.credit_ledger l
      where l.appointment_id = ${id}::uuid and l.entry_kind in ('consume', 'override_consume')`);
    consume = found[0];
    if (consume === undefined) throw new DomainError('INTERNAL_ERROR');
  }
  const overrideFunded = consume !== undefined && consume.override_id !== null;
  // Override funding is always reversed (D142), so the recorded choice is "returned"; a package keeps the debit only
  // when the actor chose so (every actor states return_credit on a trainer session; the UI default is client-side, D131).
  const returnCredit = isTrainerSession ? (overrideFunded ? true : body.return_credit === true) : null;
  const afterStart = Temporal.Instant.compare(lockedNow, Temporal.Instant.from(row.starts_at)) >= 0;

  // ---- 1. the cancel (the version is bumped by the table's touch trigger)
  const cancelled = await tx.execute<{ version: number }>(sql`
    update app.appointments
    set status = 'cancelled', cancelled_at = ${lockedNow.toString()}::timestamptz, cancel_reason = ${body.reason},
        cancel_return_credit = ${returnCredit}::boolean
    where id = ${id}::uuid and version = ${row.version}::int and status = 'confirmed'
    returning version::int as version`);
  if (cancelled[0] === undefined) throw new VersionConflictError(row.version);
  const newVersion = cancelled[0].version;

  // ---- 2. the reversal
  let outcome = 'none';
  if (consume !== undefined && returnCredit === true) {
    if (!overrideFunded) {
      const dec = await tx.execute<{ id: string }>(sql`
        update app.workout_packages set used = used - 1
        where id = ${consume.package_id}::uuid and used > 0 returning id::text as id`);
      if (dec[0] === undefined) throw new DomainError('INTERNAL_ERROR');
    }
    await tx.execute(sql`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, override_id, appointment_id, entry_kind, delta,
         reverses_entry_id, reason, actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
      values (${orgId}::uuid, ${branchId}::uuid, ${row.member_id}::uuid, ${consume.package_id}::uuid,
              ${consume.override_id}::uuid, ${id}::uuid, ${overrideFunded ? 'override_return' : 'return'}, 1,
              ${consume.id}::uuid, ${overrideFunded ? 'cancel_override_reversal' : 'cancel_return'},
              app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid)`);
    outcome = overrideFunded ? 'override_reversed' : 'returned';
  } else if (isTrainerSession) {
    outcome = 'kept';
  }

  // ---- 3. the cancelled event, the outbox event and (D141) the audit row
  const before = JSON.stringify({ status: 'confirmed', version: row.version });
  const after = JSON.stringify({
    status: 'cancelled',
    version: newVersion,
    cancel_return_credit: returnCredit,
    credit: outcome,
  });
  await tx.execute(sql`
    insert into app.appointment_events
      (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
       actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
    values (${orgId}::uuid, ${branchId}::uuid, ${id}::uuid, ${newVersion}::int, 'cancelled', ${before}::text::jsonb,
            ${after}::text::jsonb, app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(),
            ${operationId}::uuid)`);

  // No RETURNING: the outbox is readable by the operator only.
  const payload = JSON.stringify({ appointment_id: id, member_id: row.member_id });
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (gen_random_uuid(), ${orgId}::uuid, ${branchId}::uuid, 'appointment', ${id}::uuid, ${newVersion}::int,
            'appointment.cancelled', 1, ${payload}::text::jsonb, ${`appointment.cancelled:${id}:${newVersion}`},
            ${lockedNow.toString()}::timestamptz, ${lockedNow.toString()}::timestamptz)`);

  if (afterStart) {
    // Only a manager gets here (assertCan): the correction of a session that has started is audited (D141).
    await tx.execute(sql`
      insert into app.audit_log
        (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
         actor_session_id, operation_id, before_redacted, after_redacted, reason)
      values (${orgId}::uuid, ${branchId}::uuid, 'appointment', ${id}::uuid, 'appointment_cancelled_after_start',
              app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid,
              ${before}::text::jsonb, ${after}::text::jsonb, ${body.reason})`);
  }

  const result = await getAppointment(tx, id, now);
  if (result === undefined) throw new DomainError('INTERNAL_ERROR');
  return result;
}
