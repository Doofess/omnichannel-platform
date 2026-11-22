import type { ActivityBody, Member, MembershipExpiryBody, RevokeBody } from '@omni/api-contract';
import { DomainError, type Permission } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { loadViewer } from '../booking/load.js';
import { hasPermission } from '../auth/permissions.js';
import type { ActorContext, Tx } from '../db/client.js';
import { loadMemberView } from './project.js';

// A member's activity switch, membership expiry and admission (plan 14, Task 7; D098, D213, D221). Manager only (the
// member_records guard trigger says the same for the API role). Each command locks the member row first (the lock
// order of the plan's Global Constraints; none of these decides anything about packages or the trainer), checks the
// version, changes the row and writes its audit row. Repeating the current value is a no-op: the Member is returned as
// it is, no row is written and the version is not looked at, since there is nothing left for a stale card to clobber.

type State = { version: number; active: boolean; expires_on: string | null; admission_state: string };

async function lockState(tx: Tx, memberId: string): Promise<State> {
  const rows = await tx.execute<State>(sql`
    select m.version::int as version, m.active, m.membership_expires_on::text as expires_on, m.admission_state
    from app.member_records m where m.id = ${memberId}::uuid and m.hidden_at is null for update`);
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return rows[0];
}

export type Who = { org: string; branch: string; staffId: string };

export async function whoIs(tx: Tx, actor: ActorContext, permission: Permission): Promise<Who> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined || !hasPermission(actor.role, permission)) throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  return { org, branch, staffId: viewer.staffId };
}

export async function audit(
  tx: Tx,
  actor: ActorContext,
  who: Who,
  a: { memberId: string; action: string; before: unknown; after: unknown; reason: string | null; operationId: string },
): Promise<void> {
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${who.org}::uuid, ${who.branch}::uuid, 'member', ${a.memberId}::uuid, ${a.action},
            app.ctx_account(), ${who.staffId}::uuid, ${actor.role}, app.ctx_session(), ${a.operationId}::uuid,
            ${JSON.stringify(a.before)}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb, ${a.reason})`);
}

async function admissionEvent(
  tx: Tx,
  actor: ActorContext,
  who: Who,
  e: { memberId: string; kind: 'reactivate' | 'set_inactive' | 'revoke'; reason: string; change: unknown },
): Promise<void> {
  await tx.execute(sql`
    insert into app.admission_events
      (organization_id, branch_id, member_id, event_kind, reason, redacted_change, actor_user_id, actor_staff_id,
       actor_role, actor_session_id)
    values (${who.org}::uuid, ${who.branch}::uuid, ${e.memberId}::uuid, ${e.kind}, ${e.reason},
            ${JSON.stringify(e.change)}::text::jsonb, app.ctx_account(), ${who.staffId}::uuid, ${actor.role},
            app.ctx_session())`);
}

/** Switches a member on or off (D098). Their appointments, history and notices stay as they are. */
export async function setActivity(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: ActivityBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const who = await whoIs(tx, actor, 'members.activity');
  const state = await lockState(tx, memberId);
  if (state.active === body.active) return loadMemberView(tx, actor, memberId, today);
  if (state.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  await tx.execute(sql`
    update app.member_records set active = ${body.active}, activity_changed_at = now() where id = ${memberId}::uuid`);
  await admissionEvent(tx, actor, who, {
    memberId,
    kind: body.active ? 'reactivate' : 'set_inactive',
    reason: body.reason,
    change: { active: body.active },
  });
  await audit(tx, actor, who, {
    memberId,
    action: 'member.activity',
    before: { active: state.active },
    after: { active: body.active },
    reason: body.reason,
    operationId,
  });
  return loadMemberView(tx, actor, memberId, today);
}

/** Sets, moves (earlier too, D221) or removes the membership's last day. */
export async function setMembershipExpiry(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: MembershipExpiryBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const who = await whoIs(tx, actor, 'members.activity');
  const state = await lockState(tx, memberId);
  if (state.expires_on === body.expires_on) return loadMemberView(tx, actor, memberId, today);
  if (state.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  await tx.execute(sql`
    update app.member_records set membership_expires_on = ${body.expires_on}::date where id = ${memberId}::uuid`);
  await audit(tx, actor, who, {
    memberId,
    action: 'member.membership_expiry',
    before: { membership_expires_on: state.expires_on },
    after: { membership_expires_on: body.expires_on },
    reason: body.reason,
    operationId,
  });
  return loadMemberView(tx, actor, memberId, today);
}

/**
 * Withdraws the member's admission: the state becomes `revoked` and their live account binding ends, so their sessions
 * stop acting as the member. Appointments, history and credit are left alone.
 */
export async function revokeAdmission(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: RevokeBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const who = await whoIs(tx, actor, 'members.admission');
  const state = await lockState(tx, memberId);
  if (state.admission_state === 'revoked') return loadMemberView(tx, actor, memberId, today);
  if (state.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  await tx.execute(sql`
    update app.member_records set admission_state = 'revoked', admission_changed_at = now() where id = ${memberId}::uuid`);
  await tx.execute(sql`
    update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'admission_revoked'
    where member_id = ${memberId}::uuid and revoked_at is null`);
  await admissionEvent(tx, actor, who, {
    memberId,
    kind: 'revoke',
    reason: body.reason,
    change: { admission_state: 'revoked' },
  });
  await audit(tx, actor, who, {
    memberId,
    action: 'member.revoke_admission',
    before: { admission_state: state.admission_state },
    after: { admission_state: 'revoked' },
    reason: body.reason,
    operationId,
  });
  return loadMemberView(tx, actor, memberId, today);
}
