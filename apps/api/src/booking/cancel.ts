import { DomainError, assertCan, isFundedKind, isWorkoutKind, type Actor, type ApptFacts } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { hasPermission, mayReturnWorkoutCredit } from '../auth/permissions.js';
import { insertNoChargeRequest } from '../credit-requests/create.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { compareIds, lockScope } from './containment.js';
import { getAppointment, loadViewer, type AppointmentRow, type Viewer } from './load.js';

// POST /appointments/{id}/cancel (plan 3, Task 6; spec 4.2). One transaction, in this order (X13): the member scope
// lock, the appointment row lock, assertCan, the version check, the cancel itself, THEN the reversal (package used - 1
// and a `return` ledger row, or an `override_return`), the cancelled event, the outbox event and, for a manager
// correcting after the start (D141), an audit_log row. The database refuses a `return` row unless the appointment is
// already cancelled with cancel_return_credit = true, which is why the cancel comes first.
//
// A couples session (plan 15, Task 6) has one consume entry per partner. Both partners are locked in ascending member id,
// then the packages that funded it in ascending package id (the order a couples booking takes them). `return_credit`
// is the actor's one choice: with true each package-funded side goes back to its own source package, even if that package
// has expired since (D148); with false neither does. An override-funded side is always reversed, without adding a workout
// (D142), whatever the choice. cancel_return_credit stores the actor's choice for a couples session.
//
// A counselling meeting (plan 21) is funded like a trainer session and cancels the same way, with one exception: a
// meeting booked before counselling packages (unfunded_legacy) used no session, takes no return choice and writes no
// ledger row.

export type CancelBody = {
  expected_version: number;
  confirmed: true;
  reason: string;
  return_credit?: boolean | undefined;
  /** A requester keeps the credit and asks a decider to return it (D311); workouts only, with `return_credit: false`. */
  no_charge_request?: { reason: string } | undefined;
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
    partnerMemberId: row.partner_member_id,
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

  // a couples session locks both partners, in ascending member id (the stored first member is the smaller)
  for (const memberId of first.partner_member_id === null ? [first.member_id] : [first.member_id, first.partner_member_id].sort(compareIds)) {
    await lockScope(tx, memberId, first.provider_staff_id, null);
  }
  const locked = await tx.execute<{ id: string }>(
    sql`select a.id::text as id from app.appointments a where a.id = ${id}::uuid for update`,
  );
  if (locked[0] === undefined) throw new DomainError('FORBIDDEN');

  // ---- everything below reads the row as it is now, under both locks
  const row = await getAppointment(tx, id, now);
  if (row === undefined) throw new DomainError('NOT_FOUND');
  const lockedNow = await clock(); // after the locks: time that passed while waiting for them counts (D141)
  check(row, viewer, lockedNow);

  // funded: a workout, or a counselling meeting that is not legacy; only those have a ledger entry and a return choice
  const isWorkout = isFundedKind(row.kind) && !row.unfunded_legacy;
  const isCouples = row.kind === 'couples_session';
  if (!isWorkout && body.return_credit !== undefined) {
    invalid('return_credit', 'Not allowed for a meeting that used no session.');
  }
  if (isWorkout && body.return_credit === undefined) {
    invalid(
      'return_credit',
      isCouples
        ? 'Required for a couples session.'
        : row.kind === 'consultant_meeting'
          ? 'Required for a counselling meeting.'
          : 'Required for a trainer session.',
    );
  }
  // Returning a workout directly is the no-charge cancel (D291, D311): the deciders only; counselling keeps today's rule.
  if (body.return_credit === true && isWorkoutKind(row.kind) && !mayReturnWorkoutCredit(viewer.role)) {
    throw new DomainError('FORBIDDEN');
  }
  // A requester keeps the credit and files a request instead (D311); counselling and consultant meetings have none (D312).
  const request = body.no_charge_request;
  if (request !== undefined) {
    if (!isWorkoutKind(row.kind)) invalid('no_charge_request', 'Only for a trainer or couples session.');
    if (mayReturnWorkoutCredit(viewer.role)) invalid('no_charge_request', 'Not needed: this role returns the session credit itself.');
    if (!hasPermission(viewer.role, 'credits.request_no_charge')) throw new DomainError('FORBIDDEN');
    if (body.return_credit !== false) invalid('return_credit', 'Must be false with a no-charge request.');
  }
  if (body.expected_version !== row.version) throw new VersionConflictError(row.version);

  // ---- how the session was funded: one consume entry per member (two for a couples session)
  type Funding = { id: string; member_id: string; package_id: string | null; override_id: string | null };
  const funding: Funding[] = [];
  if (isWorkout) {
    const found = await tx.execute<Funding>(sql`
      select l.id::text as id, l.member_id::text as member_id, l.package_id::text as package_id,
             l.override_id::text as override_id
      from app.credit_ledger l
      where l.appointment_id = ${id}::uuid and l.entry_kind in ('consume', 'override_consume')
      order by l.member_id`);
    funding.push(...found);
    if (funding.length !== (isCouples ? 2 : 1)) throw new DomainError('INTERNAL_ERROR');
  }
  // an override-funded session returns nothing to ask for (D142): the request needs a consume entry to keep
  if (request !== undefined && !funding.some((f) => f.override_id === null)) {
    invalid('no_charge_request', 'Nothing to return: no session credit was used from a package.');
  }
  // Override funding is always reversed (D142), so for a trainer session the recorded choice is "returned"; a package
  // keeps the debit only when the actor chose so (every actor states return_credit on a workout session; the UI default
  // is client-side, D131). A couples session records the actor's choice as given: its sides are reversed one by one.
  const actorReturn = body.return_credit === true;
  const returnCredit = isWorkout
    ? isCouples
      ? actorReturn
      : funding[0]!.override_id !== null
        ? true
        : actorReturn
    : null;
  const afterStart = Temporal.Instant.compare(lockedNow, Temporal.Instant.from(row.starts_at)) >= 0;

  // The packages that funded it, locked in ascending id before anything is written (the global package lock order).
  const packageIds = funding.flatMap((f) => (f.package_id === null ? [] : [f.package_id])).sort(compareIds);
  if (packageIds.length > 0) {
    await tx.execute(sql`
      select p.id from app.workout_packages p
      where p.id in (${sql.join(packageIds.map((x) => sql`${x}::uuid`), sql`, `)}) order by p.id for update`);
  }

  // ---- 1. the cancel (the version is bumped by the table's touch trigger)
  const cancelled = await tx.execute<{ version: number }>(sql`
    update app.appointments
    set status = 'cancelled', cancelled_at = ${lockedNow.toString()}::timestamptz, cancel_reason = ${body.reason},
        cancel_return_credit = ${returnCredit}::boolean
    where id = ${id}::uuid and version = ${row.version}::int and status = 'confirmed'
    returning version::int as version`);
  if (cancelled[0] === undefined) throw new VersionConflictError(row.version);
  const newVersion = cancelled[0].version;

  // ---- 2. the reversal, each side to its own source, in ascending package id
  const outcomeOf = new Map<string, string>();
  const ordered = [...funding].sort((x, y) => compareIds(x.package_id ?? '', y.package_id ?? ''));
  for (const side of ordered) {
    const overrideFunded = side.override_id !== null;
    if (!(overrideFunded || returnCredit === true)) {
      outcomeOf.set(side.member_id, 'kept');
      continue;
    }
    if (!overrideFunded) {
      const dec = await tx.execute<{ id: string }>(sql`
        update app.workout_packages set used = used - 1
        where id = ${side.package_id}::uuid and used > 0 returning id::text as id`);
      if (dec[0] === undefined) throw new DomainError('INTERNAL_ERROR');
    }
    await tx.execute(sql`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, override_id, appointment_id, entry_kind, delta,
         reverses_entry_id, reason, actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
      values (${orgId}::uuid, ${branchId}::uuid, ${side.member_id}::uuid, ${side.package_id}::uuid,
              ${side.override_id}::uuid, ${id}::uuid, ${overrideFunded ? 'override_return' : 'return'}, 1,
              ${side.id}::uuid, ${overrideFunded ? 'cancel_override_reversal' : 'cancel_return'},
              app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid)`);
    outcomeOf.set(side.member_id, overrideFunded ? 'override_reversed' : 'returned');
  }
  if (request !== undefined) {
    await insertNoChargeRequest(tx, actor, row, request.reason, operationId);
  }
  // `credit` is the first (stored) member's outcome, `partner_credit` the second's; both are absent for a meeting.
  const outcome = isWorkout ? (outcomeOf.get(row.member_id) ?? 'none') : 'none';
  const partnerOutcome = isCouples && row.partner_member_id !== null ? (outcomeOf.get(row.partner_member_id) ?? 'none') : null;

  // ---- 3. the cancelled event, the outbox event and (D141) the audit row
  const before = JSON.stringify({ status: 'confirmed', version: row.version });
  const after = JSON.stringify({
    status: 'cancelled',
    version: newVersion,
    cancel_return_credit: returnCredit,
    credit: outcome,
    ...(partnerOutcome === null ? {} : { partner_credit: partnerOutcome }),
  });
  await tx.execute(sql`
    insert into app.appointment_events
      (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
       actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
    values (${orgId}::uuid, ${branchId}::uuid, ${id}::uuid, ${newVersion}::int, 'cancelled', ${before}::text::jsonb,
            ${after}::text::jsonb, app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(),
            ${operationId}::uuid)`);

  // No RETURNING: the outbox is readable by the operator only.
  const payload = JSON.stringify({
    appointment_id: id,
    member_id: row.member_id,
    ...(row.partner_member_id === null ? {} : { partner_member_id: row.partner_member_id }),
  });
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
