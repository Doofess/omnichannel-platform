import { randomUUID } from 'node:crypto';
import type { ConsultantAssignment, Member, ReassignConsultantBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { loadMember, loadViewer, paginate, staffAccessOn } from '../booking/load.js';
import { mayHandleConsultants } from '../auth/permissions.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError } from '../http/problem.js';
import { assertNotHidden, lockMember } from './packages.js';
import { loadMemberView } from './project.js';

// The member's assigned consultant (plan 21, ruling 6). It mirrors the trainer assignment (assignments.ts), minus the
// couple fan-out: a consultant is per member, not per couple. A reassignment closes the current row and opens the new one
// in the same transaction (the table's exclusion constraint is the final guard). Meetings already booked with the old
// consultant stay with them. Lock order: the member row FOR UPDATE, then the current assignment FOR UPDATE.
// A staff id without a live consultant grant in the branch is PROVIDER_UNAVAILABLE, raised by the table's trigger (the
// same answer reassignTrainer gives for a non-trainer).

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

/** The member's current consultant (database clock), if the actor may see the assignment. */
export async function currentConsultant(tx: Tx, memberId: string): Promise<string | null> {
  const rows = await tx.execute<{ consultant: string }>(sql`
    select ca.consultant_staff_id::text as consultant from app.consultant_assignments ca
    where ca.member_id = ${memberId}::uuid and ca.valid_from <= now() and (ca.valid_until is null or ca.valid_until > now())
    order by ca.valid_from desc limit 1`);
  return rows[0]?.consultant ?? null;
}

/** The current consultant with the name to show. The name is empty when the actor cannot read the staff row. */
export async function currentConsultantCard(tx: Tx, memberId: string): Promise<{ staff_id: string; display_name: string } | null> {
  const rows = await tx.execute<{ consultant: string; name: string | null }>(sql`
    select ca.consultant_staff_id::text as consultant,
           (select app.shown_name(s.name_he, s.name_en) from app.staff_members s where s.id = ca.consultant_staff_id) as name
    from app.consultant_assignments ca
    where ca.member_id = ${memberId}::uuid and ca.valid_from <= now() and (ca.valid_until is null or ca.valid_until > now())
    order by ca.valid_from desc limit 1`);
  const row = rows[0];
  return row === undefined ? null : { staff_id: row.consultant, display_name: row.name ?? '' };
}

// ------------------------------------------------------------------------------------------------------ write

/** A receptionist, consultant or manager (re)assigns a member's consultant. Returns the updated member. */
export async function reassignConsultant(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: ReassignConsultantBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined) throw new DomainError('FORBIDDEN');
  if (!mayHandleConsultants(actor.role)) throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  const staffId = viewer.staffId;

  const version = await lockMember(tx, memberId);
  if (version !== body.expected_member_version) throw new DomainError('VERSION_CONFLICT');
  const currents = await tx.execute<{ id: string; consultant: string }>(sql`
    select ca.id::text as id, ca.consultant_staff_id::text as consultant from app.consultant_assignments ca
    where ca.member_id = ${memberId}::uuid and ca.valid_from <= now() and (ca.valid_until is null or ca.valid_until > now())
    order by ca.valid_from desc limit 1 for update`);
  const current = currents[0] ?? null;
  if (current !== null && current.consultant === body.consultant_staff_id) {
    throw new InvalidRequestError([{ field: 'consultant_staff_id', message: 'The member already has this consultant.' }]);
  }
  // D499: a member is not moved to a consultant whose access to the branch is off (moving away from one stays allowed)
  if (!(await staffAccessOn(tx, body.consultant_staff_id, branch))) throw new DomainError('PROVIDER_ACCESS_OFF');
  if (current !== null) {
    await tx.execute(sql`update app.consultant_assignments set valid_until = now() where id = ${current.id}::uuid`);
  }
  const assignmentId = randomUUID();
  await tx.execute(sql`
    insert into app.consultant_assignments
      (id, organization_id, branch_id, member_id, consultant_staff_id, valid_from, reason, actor_user_id, actor_staff_id,
       actor_role, actor_session_id)
    values (${assignmentId}::uuid, ${org}::uuid, ${branch}::uuid, ${memberId}::uuid, ${body.consultant_staff_id}::uuid, now(),
            ${body.reason}, app.ctx_account(), ${staffId}::uuid, app.ctx_role(), app.ctx_session())`);
  // the member's version moves with the change, so a stale card is caught by the next write
  const bumped = await tx.execute<{ version: number }>(sql`
    update app.member_records set updated_at = now() where id = ${memberId}::uuid returning version::int as version`);
  const newVersion = bumped[0]?.version;
  if (newVersion === undefined) throw new DomainError('INTERNAL_ERROR');

  // No RETURNING: the outbox is not readable by the API role.
  const payload = JSON.stringify({
    member_id: memberId,
    from_staff_id: current?.consultant ?? null,
    to_staff_id: body.consultant_staff_id,
  });
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${org}::uuid, ${branch}::uuid, 'member', ${memberId}::uuid, ${newVersion}::bigint,
            'member.consultant_reassigned', 1, ${payload}::text::jsonb, ${`member.consultant_reassigned:${assignmentId}`},
            now(), now())`);
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${org}::uuid, ${branch}::uuid, 'member', ${memberId}::uuid, 'member.reassign_consultant',
            app.ctx_account(), ${staffId}::uuid, app.ctx_role(), app.ctx_session(), ${operationId}::uuid,
            ${JSON.stringify({ consultant_staff_id: current?.consultant ?? null })}::text::jsonb,
            ${JSON.stringify({ consultant_staff_id: body.consultant_staff_id, assignment_id: assignmentId })}::text::jsonb,
            ${body.reason})`);
  return loadMemberView(tx, actor, memberId, today);
}

// ------------------------------------------------------------------------------------------------------- read

/**
 * A page of the member's consultant assignments, newest first, for receptionists, consultants and managers. A member the
 * actor's row policies hide is NOT_FOUND. `after` is the decoded cursor [valid_from, id].
 */
export async function listConsultantAssignments(tx: Tx, actor: ActorContext, memberId: string, after: string[] | null, limit: number) {
  const viewer = await loadViewer(tx, actor);
  if (!mayHandleConsultants(viewer.role)) throw new DomainError('FORBIDDEN');
  if ((await loadMember(tx, memberId)) === undefined) throw new DomainError('NOT_FOUND');
  await assertNotHidden(tx, memberId); // D500: a hidden card is out of every staff read
  const rows = await tx.execute<ConsultantAssignment>(sql`
    select ca.id::text as id, ca.member_id::text as member_id, ca.consultant_staff_id::text as consultant_staff_id,
      coalesce((select app.shown_name(s.name_he, s.name_en) from app.staff_members s where s.id = ca.consultant_staff_id), '') as consultant_display_name,
      to_char(ca.valid_from at time zone 'UTC', ${TS}) as valid_from,
      to_char(ca.valid_until at time zone 'UTC', ${TS}) as valid_until, ca.reason
    from app.consultant_assignments ca
    where ca.member_id = ${memberId}::uuid
      ${after === null ? sql`` : sql`and (ca.valid_from, ca.id) < (${after[0]!}::timestamptz, ${after[1]!}::uuid)`}
    order by ca.valid_from desc, ca.id desc limit ${limit + 1}`);
  return paginate([...rows], limit, (r) => [r.valid_from, r.id]);
}
