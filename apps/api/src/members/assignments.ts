import { randomUUID } from 'node:crypto';
import type { Assignment, ReassignBody, ReassignResult } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { loadMember, loadProfile, loadViewer, memberDirectory, paginate } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError } from '../http/problem.js';
import { lockMember } from './packages.js';
import { loadMemberView } from './project.js';

// Trainer assignments and reassignment (plan 14, Task 6; D124). A reassignment closes the member's current row and opens
// a new one in the same transaction, so there is never a gap or an overlap (the table's exclusion constraint is the
// final guard). Sessions already booked with the old trainer stay with them until someone moves them (D124).
//
// Lock order (the plan's Global Constraints): the member row FOR UPDATE, then the current assignment FOR UPDATE. A
// reassignment decides nothing about packages, so it skips that step, as the expiry extension does.

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

type AssignmentRow = {
  id: string;
  member_id: string;
  trainer_staff_id: string;
  trainer_display_name: string | null;
  valid_from: string;
  valid_until: string | null;
  reason: string;
};

const ASSIGNMENT_COLUMNS = sql`ta.id::text as id, ta.member_id::text as member_id, ta.trainer_staff_id::text as trainer_staff_id,
  (select s.display_name from app.staff_members s where s.id = ta.trainer_staff_id) as trainer_display_name,
  to_char(ta.valid_from at time zone 'UTC', ${TS}) as valid_from,
  to_char(ta.valid_until at time zone 'UTC', ${TS}) as valid_until, ta.reason`;

function toAssignment(row: AssignmentRow, withReason: boolean): Assignment {
  return {
    id: row.id,
    member_id: row.member_id,
    trainer_staff_id: row.trainer_staff_id,
    trainer_display_name: row.trainer_display_name ?? '',
    valid_from: row.valid_from,
    valid_until: row.valid_until,
    reason: withReason ? row.reason : null,
  };
}

/** Step 2 of the lock order: the member's current assignment (database clock), locked. Null when there is none. */
async function lockCurrentAssignment(tx: Tx, memberId: string): Promise<{ id: string; trainer: string } | null> {
  const rows = await tx.execute<{ id: string; trainer: string }>(sql`
    select ta.id::text as id, ta.trainer_staff_id::text as trainer from app.trainer_assignments ta
    where ta.member_id = ${memberId}::uuid and ta.valid_from <= now() and (ta.valid_until is null or ta.valid_until > now())
    order by ta.valid_from desc limit 1 for update`);
  return rows[0] ?? null;
}

// ------------------------------------------------------------------------------------------------------ write

/** A consultant or a manager (re)assigns a member's trainer (D124). The old trainer's booked sessions stay. */
export async function reassignTrainer(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: ReassignBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<ReassignResult> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined) throw new DomainError('FORBIDDEN');
  if (actor.role !== 'consultant' && actor.role !== 'manager') throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  const staffId = viewer.staffId;

  const version = await lockMember(tx, memberId);
  if (version !== body.expected_member_version) throw new DomainError('VERSION_CONFLICT');
  const current = await lockCurrentAssignment(tx, memberId);
  if (current !== null && current.trainer === body.trainer_staff_id) {
    throw new InvalidRequestError([{ field: 'trainer_staff_id', message: 'The member already trains with this trainer.' }]);
  }
  // the new trainer must work as an enabled trainer in this branch
  const profile = await loadProfile(tx, branch, body.trainer_staff_id, 'trainer');
  if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) {
    throw new DomainError('PROVIDER_UNAVAILABLE');
  }

  // close the old row and open the new one at the same database instant
  if (current !== null) {
    await tx.execute(sql`update app.trainer_assignments set valid_until = now() where id = ${current.id}::uuid`);
  }
  const assignmentId = randomUUID();
  await tx.execute(sql`
    insert into app.trainer_assignments
      (id, organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_user_id, actor_staff_id,
       actor_role, actor_session_id)
    values (${assignmentId}::uuid, ${org}::uuid, ${branch}::uuid, ${memberId}::uuid, ${body.trainer_staff_id}::uuid, now(),
            ${body.reason}, app.ctx_account(), ${staffId}::uuid, app.ctx_role(), app.ctx_session())`);
  // the member's version moves with the change, so a stale card is caught by the next write
  const bumped = await tx.execute<{ version: number }>(sql`
    update app.member_records set updated_at = now() where id = ${memberId}::uuid returning version::int as version`);
  const newVersion = bumped[0]?.version;
  if (newVersion === undefined) throw new DomainError('INTERNAL_ERROR');

  // No RETURNING: the outbox is not readable by the API role.
  const payload = JSON.stringify({
    member_id: memberId,
    from_trainer_staff_id: current?.trainer ?? null,
    to_trainer_staff_id: body.trainer_staff_id,
  });
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${org}::uuid, ${branch}::uuid, 'member', ${memberId}::uuid, ${newVersion}::bigint,
            'member.trainer_reassigned', 1, ${payload}::text::jsonb, ${`member.trainer_reassigned:${assignmentId}`},
            now(), now())`);
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${org}::uuid, ${branch}::uuid, 'member', ${memberId}::uuid, 'member.reassign_trainer',
            app.ctx_account(), ${staffId}::uuid, app.ctx_role(), app.ctx_session(), ${operationId}::uuid,
            ${JSON.stringify({ trainer_staff_id: current?.trainer ?? null })}::text::jsonb,
            ${JSON.stringify({ trainer_staff_id: body.trainer_staff_id, assignment_id: assignmentId })}::text::jsonb,
            ${body.reason})`);

  const rows = await tx.execute<AssignmentRow>(sql`
    select ${ASSIGNMENT_COLUMNS} from app.trainer_assignments ta where ta.id = ${assignmentId}::uuid`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return { assignment: toAssignment(rows[0], true), member: await loadMemberView(tx, actor, memberId, today) };
}

// ------------------------------------------------------------------------------------------------------- read

/**
 * A page of the member's trainer assignments, newest first. A member sees only the current row, without the staff
 * reason; a trainer only the rows naming them; consultants, receptionists and managers every row. A member the actor's
 * row policies hide is NOT_FOUND. `after` is the decoded cursor [valid_from, id].
 */
export async function listAssignments(tx: Tx, actor: ActorContext, memberId: string, after: string[] | null, limit: number) {
  const viewer = await loadViewer(tx, actor);
  let scope = sql`true`;
  if (viewer.role === 'member') {
    if (viewer.memberId !== memberId) throw new DomainError('NOT_FOUND');
    scope = sql`ta.valid_from <= now() and (ta.valid_until is null or ta.valid_until > now())`;
  } else {
    if ((await loadMember(tx, memberId)) === undefined) throw new DomainError('NOT_FOUND');
    if (viewer.role === 'trainer') {
      if (viewer.staffId === null) throw new DomainError('FORBIDDEN');
      scope = sql`ta.trainer_staff_id = ${viewer.staffId}::uuid`;
    }
  }
  const rows = await tx.execute<AssignmentRow>(sql`
    select ${ASSIGNMENT_COLUMNS} from app.trainer_assignments ta
    where ta.member_id = ${memberId}::uuid and ${scope}
      ${after === null ? sql`` : sql`and (ta.valid_from, ta.id) < (${after[0]!}::timestamptz, ${after[1]!}::uuid)`}
    order by ta.valid_from desc, ta.id desc limit ${limit + 1}`);
  const page = paginate([...rows], limit, (r) => [r.valid_from, r.id]);
  // A member cannot read staff rows; their current trainer's name comes from the member provider directory (definer).
  if (viewer.role === 'member' && page.rows.some((r) => r.trainer_display_name === null)) {
    const names = new Map((await memberDirectory(tx)).map((d) => [d.staff_id, d.display_name]));
    for (const r of page.rows) r.trainer_display_name ??= names.get(r.trainer_staff_id) ?? null;
  }
  return { ...page, rows: page.rows.map((r) => toAssignment(r, viewer.role !== 'member')) };
}
