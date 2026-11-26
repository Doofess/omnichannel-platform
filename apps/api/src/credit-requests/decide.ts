import type {
  ApproveCreditRequestBody,
  CreditRequest,
  RejectCreditRequestBody,
  WithdrawCreditRequestBody,
} from '@omni/api-contract';
import { DomainError, type Permission } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { hasPermission, requirePermission } from '../auth/permissions.js';
import { compareIds } from '../booking/containment.js';
import { loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { lockMember } from '../members/packages.js';
import { applyFreeWorkout } from '../sales/free-workout.js';
import { auditCreditRequest, emitCreditRequestEvent } from './create.js';
import { loadCreditRequest } from './list.js';

// Deciding credit requests (plan 32, Task 4; D291, D303, D311-D314). A decider approves or rejects an open request; the
// requester withdraws their own. The checks come in a fixed order, so that a refusal never depends on the database
// policy being the thing that answers: the request is read under the caller's row policy (NOT_FOUND when hidden), then
// the permission for its kind (FORBIDDEN), then "not your own" (REQUEST_OWN), then that it is still open
// (REQUEST_CLOSED), then the request row is locked, and only then the version (VERSION_CONFLICT) and the writes.
//
// Lock order: the request FOR UPDATE, then the member rows in ascending id, then the packages in ascending id, which is
// the order a cancel takes them. Approving a free workout takes the members and packages inside `applyFreeWorkout`.
// Approving a no-charge request writes one `return` ledger row per member that still holds an unreversed `consume` entry
// of the appointment, to the package that entry used (an expired package included, D148), and never touches the
// appointment: the commit-time ledger guard lets the row through because the request is approved.
//
// Read-only grants: `requireWritable` asks `app.actor_can` (which needs can_write). The row policy already hides every
// request from a read-only decider (approve and reject give NOT_FOUND); the requester still sees their own row, so a
// read-only withdraw is FORBIDDEN, not REQUEST_CLOSED.

type Peek = {
  id: string;
  kind: string;
  state: string;
  member_id: string;
  couple_id: string | null;
  workout_kind: string | null;
  appointment_id: string | null;
  requested_by: string;
  requested_role: string;
  reason: string;
};

const DECIDE: Record<string, Permission> = {
  free_workout: 'requests.decide_free_workout',
  no_charge_cancel: 'requests.decide_no_charge',
};
const REQUEST: Record<string, Permission> = {
  free_workout: 'credits.request_free_workout',
  no_charge_cancel: 'credits.request_no_charge',
};

async function viewerStaff(tx: Tx, actor: ActorContext): Promise<string> {
  if (actor.orgId === undefined || actor.branchId === undefined) throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  return viewer.staffId;
}

/** The request as the caller's row policy shows it; NOT_FOUND when it hides it. */
async function peek(tx: Tx, id: string): Promise<Peek> {
  const rows = await tx.execute<Peek>(sql`
    select r.id::text as id, r.kind, r.state, r.member_id::text as member_id, r.couple_id::text as couple_id,
           r.workout_kind, r.appointment_id::text as appointment_id, r.requested_by_staff_id::text as requested_by,
           r.requested_role, r.reason
    from app.credit_requests r where r.id = ${id}::uuid`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0];
}

/** A read-only grant (can_write false) may not act on requests, whatever the role permits. */
export async function requireWritable(tx: Tx, p: Permission): Promise<void> {
  const rows = await tx.execute<{ ok: boolean | null }>(sql`select app.actor_can(${p}) as ok`);
  if (rows[0]?.ok !== true) throw new DomainError('FORBIDDEN');
}

/**
 * Locks the request row and checks it is still open at the version the caller saw. A closed row is not updatable under
 * the row policy, so a decision that closed it while this waited for the lock leaves no row to lock: REQUEST_CLOSED.
 */
async function lockOpen(tx: Tx, id: string, expectedVersion: number): Promise<void> {
  const rows = await tx.execute<{ state: string; version: number }>(sql`
    select r.state, r.version::int as version from app.credit_requests r where r.id = ${id}::uuid for update`);
  const row = rows[0];
  if (row === undefined || row.state !== 'open') throw new DomainError('REQUEST_CLOSED');
  if (row.version !== expectedVersion) throw new VersionConflictError(row.version);
}

/** The decider's checks, in order, up to "still open". */
async function forDecision(tx: Tx, actor: ActorContext, id: string): Promise<Peek> {
  const staffId = await viewerStaff(tx, actor);
  const row = await peek(tx, id);
  requirePermission(actor.role, DECIDE[row.kind] ?? 'requests.decide_no_charge');
  // defence in depth: the row policy already hides the row from a read-only decider
  await requireWritable(tx, DECIDE[row.kind] ?? 'requests.decide_no_charge');
  if (row.requested_by === staffId) throw new DomainError('REQUEST_OWN');
  if (row.state !== 'open') throw new DomainError('REQUEST_CLOSED');
  return row;
}

/** Closes the locked request: the decider, their acting role, the note, and for a free workout the sale and expiry. */
async function close(
  tx: Tx,
  id: string,
  state: 'approved' | 'rejected',
  note: string | undefined,
  grant: { saleId: string; expiresOn: string | null } | null,
): Promise<void> {
  const trimmed = note?.trim() ?? '';
  const done = await tx.execute<{ id: string }>(sql`
    update app.credit_requests
    set state = ${state}, decided_by_staff_id = app.actor_staff_id(), decided_role = app.ctx_role(), decided_at = now(),
        decision_note = ${trimmed === '' ? null : trimmed}, expires_on = ${grant?.expiresOn ?? null}::date,
        sale_id = ${grant?.saleId ?? null}::uuid
    where id = ${id}::uuid and state = 'open'
    returning id::text as id`);
  if (done[0] === undefined) throw new DomainError('REQUEST_CLOSED');
}

/** Tells the requester the decision (D314: also once they lost the role). The notice itself is the worker's. */
const emitDecided = (tx: Tx, actor: ActorContext, row: Peek, state: 'approved' | 'rejected', note: string | undefined) =>
  emitCreditRequestEvent(tx, actor, row.id, 'decided', {
    kind: row.kind,
    state,
    member_id: row.member_id,
    requested_by_staff_id: row.requested_by,
    note: note?.trim() || null,
  });

// ------------------------------------------------------------------------------------------------------ approve

/** Grants the free workout the request asked for, as a sale sold by the decider, and records the sale on the request. */
async function approveFreeWorkout(
  tx: Tx,
  actor: ActorContext,
  row: Peek,
  body: ApproveCreditRequestBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<{ saleId: string; expiresOn: string | null }> {
  if (row.workout_kind !== 'personal' && row.workout_kind !== 'couples') throw new DomainError('INTERNAL_ERROR');
  const result = await applyFreeWorkout(
    tx,
    actor,
    row.member_id,
    { kind: row.workout_kind, reason: row.reason, ...(body.expires_on === undefined ? {} : { expires_on: body.expires_on }) },
    operationId,
    today,
  );
  const first = 'package' in result ? result.package : result.packages[0];
  const sales = await tx.execute<{ sale_id: string; couple_id: string | null }>(sql`
    select s.id::text as sale_id, s.couple_id::text as couple_id
    from app.workout_packages p join app.package_sales s on s.id = p.sale_id
    where p.id = ${first.id}::uuid`);
  const sale = sales[0];
  if (sale === undefined) throw new DomainError('INTERNAL_ERROR');
  // the member was linked to someone else since the request was filed: the couple it names is gone
  if (row.workout_kind === 'couples' && sale.couple_id !== row.couple_id) throw new DomainError('COUPLE_REQUIRED');
  return { saleId: sale.sale_id, expiresOn: body.expires_on ?? null };
}

/** Returns the workout of each member who still holds an unreversed `consume` entry of the cancelled appointment. */
async function approveNoCharge(
  tx: Tx,
  actor: ActorContext,
  row: Peek,
  operationId: string,
): Promise<string[]> {
  if (row.appointment_id === null) throw new DomainError('INTERNAL_ERROR');
  const appts = await tx.execute<{ member_id: string; partner_member_id: string | null }>(sql`
    select a.member_id::text as member_id, a.partner_member_id::text as partner_member_id
    from app.appointments a where a.id = ${row.appointment_id}::uuid`);
  const appt = appts[0];
  if (appt === undefined) throw new DomainError('INTERNAL_ERROR');
  const members = [appt.member_id, ...(appt.partner_member_id === null ? [] : [appt.partner_member_id])].sort(compareIds);
  // D500: a cancelled workout returns to the package of a hidden (frozen) card too: the card stays hidden, nothing new is
  // credited and the member is not told (a hidden card is no recipient).
  for (const memberId of members) await lockMember(tx, memberId, true);

  const entries = await tx.execute<{ id: string; member_id: string; package_id: string }>(sql`
    select l.id::text as id, l.member_id::text as member_id, l.package_id::text as package_id
    from app.credit_ledger l
    where l.appointment_id = ${row.appointment_id}::uuid and l.entry_kind = 'consume' and l.package_id is not null
      and not exists (select 1 from app.credit_ledger r where r.reverses_entry_id = l.id)
    order by l.package_id`);
  // the workout is no longer held (it came back some other way): there is nothing left to approve
  if (entries.length === 0) throw new DomainError('INVALID_REQUEST');
  await tx.execute(sql`
    select p.id from app.workout_packages p
    where p.id in (${sql.join(entries.map((e) => sql`${e.package_id}::uuid`), sql`, `)}) order by p.id for update`);
  for (const entry of entries) {
    const dec = await tx.execute<{ id: string }>(sql`
      update app.workout_packages set used = used - 1
      where id = ${entry.package_id}::uuid and used > 0 returning id::text as id`);
    if (dec[0] === undefined) throw new DomainError('INTERNAL_ERROR');
    await tx.execute(sql`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reverses_entry_id,
         credit_request_id, reason, actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
      values (${actor.orgId}::uuid, ${actor.branchId}::uuid, ${entry.member_id}::uuid, ${entry.package_id}::uuid,
              ${row.appointment_id}::uuid, 'return', 1, ${entry.id}::uuid, ${row.id}::uuid, 'no_charge_return',
              app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid)`);
  }
  return entries.map((e) => e.member_id);
}

/**
 * A decider approves: a free workout is granted (the optional expiry is the decider's, D309) or the cancelled workout is
 * returned to each member's package. Nobody approves their own request (D313).
 */
export async function approveCreditRequest(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: ApproveCreditRequestBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<CreditRequest> {
  const row = await forDecision(tx, actor, id);
  if (row.kind !== 'free_workout' && body.expires_on !== undefined) {
    throw new InvalidRequestError([{ field: 'expires_on', message: 'Only a free session takes an expiry date.' }]);
  }
  await lockOpen(tx, id, body.expected_version);

  let after: Record<string, unknown>;
  if (row.kind === 'free_workout') {
    const grant = await approveFreeWorkout(tx, actor, row, body, operationId, today);
    await close(tx, id, 'approved', body.note, grant);
    after = { kind: row.kind, state: 'approved', sale_id: grant.saleId, expires_on: grant.expiresOn };
  } else {
    const returned = await approveNoCharge(tx, actor, row, operationId);
    await close(tx, id, 'approved', body.note, null);
    after = { kind: row.kind, state: 'approved', appointment_id: row.appointment_id, returned_member_ids: returned };
  }
  await auditCreditRequest(tx, actor, id, 'credit_request_approved', { state: 'open' }, after, body.note?.trim() || null, operationId);
  await emitDecided(tx, actor, row, 'approved', body.note);
  return loadCreditRequest(tx, id);
}

// ------------------------------------------------------------------------------------------------------- reject

/** A decider rejects: nothing is granted or returned. Nobody rejects their own request (D313). */
export async function rejectCreditRequest(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: RejectCreditRequestBody,
  operationId: string,
): Promise<CreditRequest> {
  const row = await forDecision(tx, actor, id);
  await lockOpen(tx, id, body.expected_version);
  await close(tx, id, 'rejected', body.note, null);
  await auditCreditRequest(
    tx,
    actor,
    id,
    'credit_request_rejected',
    { state: 'open' },
    { kind: row.kind, state: 'rejected' },
    body.note?.trim() || null,
    operationId,
  );
  await emitDecided(tx, actor, row, 'rejected', body.note);
  return loadCreditRequest(tx, id);
}

// ------------------------------------------------------------------------------------------------------ withdraw

/**
 * The requester withdraws their own open request (D314), only in the role they filed it in and only while that role
 * still holds the request permission for its kind: anyone else, a decider included, is FORBIDDEN.
 */
export async function withdrawCreditRequest(
  tx: Tx,
  actor: ActorContext,
  id: string,
  body: WithdrawCreditRequestBody,
  operationId: string,
): Promise<CreditRequest> {
  const staffId = await viewerStaff(tx, actor);
  const row = await peek(tx, id);
  if (row.requested_by !== staffId || actor.role !== row.requested_role || !hasPermission(actor.role, REQUEST[row.kind] ?? 'credits.request_no_charge')) {
    throw new DomainError('FORBIDDEN');
  }
  await requireWritable(tx, REQUEST[row.kind] ?? 'credits.request_no_charge');
  if (row.state !== 'open') throw new DomainError('REQUEST_CLOSED');
  await lockOpen(tx, id, body.expected_version);
  const done = await tx.execute<{ id: string }>(sql`
    update app.credit_requests set state = 'withdrawn' where id = ${id}::uuid and state = 'open' returning id::text as id`);
  if (done[0] === undefined) throw new DomainError('REQUEST_CLOSED');
  await auditCreditRequest(
    tx,
    actor,
    id,
    'credit_request_withdrawn',
    { state: 'open' },
    { kind: row.kind, state: 'withdrawn' },
    null,
    operationId,
  );
  return loadCreditRequest(tx, id);
}
