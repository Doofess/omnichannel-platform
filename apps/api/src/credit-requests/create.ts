import type { FreeWorkoutRequestBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';

/**
 * The outbox event of one step of a request (D311-D314), in the caller's transaction, so the notice is written exactly when
 * the step commits. The worker writes the inbox rows from the payload alone. No RETURNING: the outbox is not readable by the
 * API role.
 */
export async function emitCreditRequestEvent(
  tx: Tx,
  actor: ActorContext,
  requestId: string,
  step: 'created' | 'decided',
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${actor.orgId}::uuid, ${actor.branchId}::uuid, 'credit_request', ${requestId}::uuid,
            ${step === 'created' ? 1 : 2}::bigint, ${`credit_request.${step}`}, 1,
            ${JSON.stringify({ request_id: requestId, ...payload })}::text::jsonb,
            ${`credit_request.${step}:${requestId}`}, now(), now())`);
}

/**
 * Files a no-charge cancel request for an appointment that was just cancelled keeping its credit (D311): the request
 * (open, filed by the acting staff member in their acting role) and its audit row, in the caller's transaction. The
 * database checks what the row says about the appointment (cancelled, kept the credit, a workout still held, the
 * trainer asking is its provider). Returns the request id.
 */
export async function insertNoChargeRequest(
  tx: Tx,
  actor: ActorContext,
  appointment: { id: string; member_id: string; couple_id: string | null },
  reason: string,
  operationId: string,
): Promise<string> {
  const orgId = actor.orgId;
  const branchId = actor.branchId;
  const trimmed = reason.trim();
  const inserted = await tx.execute<{ id: string; staff: string }>(sql`
    insert into app.credit_requests
      (organization_id, branch_id, kind, member_id, couple_id, appointment_id, requested_by_staff_id, requested_role, reason)
    values (${orgId}::uuid, ${branchId}::uuid, 'no_charge_cancel', ${appointment.member_id}::uuid,
            ${appointment.couple_id}::uuid, ${appointment.id}::uuid, app.actor_staff_id(), app.ctx_role(), ${trimmed})
    returning id::text as id, requested_by_staff_id::text as staff`);
  const id = inserted[0]!.id;
  const staff = inserted[0]!.staff;
  await auditCreditRequest(
    tx,
    actor,
    id,
    'credit_request_created',
    null,
    {
      kind: 'no_charge_cancel',
      state: 'open',
      appointment_id: appointment.id,
      member_id: appointment.member_id,
      ...(appointment.couple_id === null ? {} : { couple_id: appointment.couple_id }),
    },
    trimmed,
    operationId,
  );
  const starts = await tx.execute<{ starts_at: string }>(sql`
    select to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as starts_at from app.appointments where id = ${appointment.id}::uuid`);
  await emitCreditRequestEvent(tx, actor, id, 'created', {
    kind: 'no_charge_cancel',
    member_id: appointment.member_id,
    requested_by_staff_id: staff,
    starts_at: starts[0]?.starts_at ?? null,
  });
  return id;
}

/** The audit row of one step of a request's life, in the caller's transaction. */
export async function auditCreditRequest(
  tx: Tx,
  actor: ActorContext,
  requestId: string,
  action: 'credit_request_created' | 'credit_request_approved' | 'credit_request_rejected' | 'credit_request_withdrawn',
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  reason: string | null,
  operationId: string,
): Promise<void> {
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, 'credit_request', ${requestId}::uuid, ${action},
            app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid,
            ${before === null ? null : JSON.stringify(before)}::text::jsonb, ${JSON.stringify(after)}::text::jsonb, ${reason})`);
}

/**
 * Files a free-workout request (D303): open, by the acting staff member in their acting role, with its audit row, in the
 * caller's transaction. A couples request carries the member's live couple. The database checks the couple and that the
 * acting role may ask (credits.request_free_workout). Returns the request id.
 */
export async function insertFreeWorkoutRequest(
  tx: Tx,
  actor: ActorContext,
  request: { memberId: string; workoutKind: 'personal' | 'couples'; coupleId: string | null },
  reason: string,
  operationId: string,
): Promise<string> {
  const trimmed = reason.trim();
  const inserted = await tx.execute<{ id: string; staff: string }>(sql`
    insert into app.credit_requests
      (organization_id, branch_id, kind, member_id, couple_id, workout_kind, requested_by_staff_id, requested_role, reason)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, 'free_workout', ${request.memberId}::uuid,
            ${request.coupleId}::uuid, ${request.workoutKind}, app.actor_staff_id(), app.ctx_role(), ${trimmed})
    returning id::text as id, requested_by_staff_id::text as staff`);
  const id = inserted[0]!.id;
  const staff = inserted[0]!.staff;
  await auditCreditRequest(
    tx,
    actor,
    id,
    'credit_request_created',
    null,
    {
      kind: 'free_workout',
      state: 'open',
      member_id: request.memberId,
      workout_kind: request.workoutKind,
      ...(request.coupleId === null ? {} : { couple_id: request.coupleId }),
    },
    trimmed,
    operationId,
  );
  await emitCreditRequestEvent(tx, actor, id, 'created', {
    kind: 'free_workout',
    member_id: request.memberId,
    requested_by_staff_id: staff,
  });
  return id;
}

/**
 * Asks a decider for a free workout for a member (credits.request_free_workout, checked by the route). The member is read
 * under the caller's own row policy first (the foreign key would not): a member the caller cannot see is NOT_FOUND. A
 * couples request needs the member's live couple (COUPLE_REQUIRED). Returns the request id.
 */
export async function requestFreeWorkout(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: FreeWorkoutRequestBody,
  operationId: string,
): Promise<string> {
  if (actor.orgId === undefined || actor.branchId === undefined) throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  const rows = await tx.execute<{ couple_id: string | null }>(sql`
    select c.id::text as couple_id
    from app.member_records m
    left join app.couples c on c.id = m.couple_id and c.unlinked_at is null
    where m.id = ${memberId}::uuid and m.hidden_at is null`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  const coupleId = body.kind === 'couples' ? rows[0].couple_id : null;
  if (body.kind === 'couples' && coupleId === null) throw new DomainError('COUPLE_REQUIRED');
  return insertFreeWorkoutRequest(tx, actor, { memberId, workoutKind: body.kind, coupleId }, body.reason, operationId);
}
