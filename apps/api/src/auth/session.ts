import { DomainError, STAFF_ROLES, type ErrorCode } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { withAccount, type ActingRole, type ActorContext, type Db, type Tx } from '../db/client.js';
import type { VerifiedToken } from './jwt.js';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BranchRole = Exclude<ActingRole, 'account'>;
export const BRANCH_ROLES: ReadonlySet<string> = new Set<BranchRole>(['member', ...STAFF_ROLES]);

/** While recovery locks an account, only reading `/me` and signing out are allowed. */
export function isRecoveryAllowed(method: string, path: string): boolean {
  return (
    (method === 'GET' && path === '/api/v1/me') || (method === 'POST' && path === '/api/v1/auth/signout')
  );
}

export interface SessionInfo {
  accountId: string;
  sessionId: string;
  accessState: 'enabled' | 'recovery_locked';
  /** The account's saved language; the viewer language of every read (L16). */
  language: 'he' | 'en';
}

interface SessionRow extends Record<string, unknown> {
  state: string;
  session_epoch: string;
  account_epoch: string;
  unexpired: boolean;
  access_state: string;
  language: string;
}

/**
 * Registers the account and session on first sight, then applies the session fence. The Supabase Auth
 * session is checked first (through `app.auth_session_is_live`, which also pins it to the token user),
 * so a deleted, expired or foreign session never creates rows. `SESSION_REVOKED` covers a revoked or
 * expired `session_access` row, an epoch mismatch, a dead Auth session, a disabled account, a first-seen session
 * created before the account's last epoch bump, and a first-seen session on a recovery-locked account.
 */
async function fence(tx: Tx, token: VerifiedToken): Promise<SessionInfo> {
  const accountId = token.sub;
  const sessionId = token.sessionId;
  const live = await tx.execute<{ live: boolean | null }>(
    sql`select app.auth_session_is_live(${sessionId}::uuid, ${accountId}::uuid) as live`,
  );
  if (live[0]?.live !== true) throw new DomainError('SESSION_REVOKED');

  // Registration runs inside app.register_session: the API role cannot insert session or account rows itself,
  // so every security column takes its canonical value there. The function registers a session only if it is
  // new to a live, enabled account AND was created after the account's last epoch bump (a session from before
  // a bump or recovery lock that the API never saw would otherwise take the post-bump epoch and become valid).
  // Already registered sessions keep their row and are judged by the epoch comparison below.
  await tx.execute(sql`select app.register_session(${sessionId}::uuid)`);

  const rows = await tx.execute<SessionRow>(sql`
    select s.state, s.security_epoch::text as session_epoch, a.security_epoch::text as account_epoch,
           s.expires_at > now() as unexpired, a.access_state, a.preferred_language as language
    from app.session_access s
    join app.app_accounts a on a.id = s.account_id
    where s.id = ${sessionId}::uuid and s.account_id = ${accountId}::uuid`);
  const row = rows[0];
  if (
    row === undefined ||
    row.state !== 'valid' ||
    row.session_epoch !== row.account_epoch ||
    !row.unexpired ||
    (row.access_state !== 'enabled' && row.access_state !== 'recovery_locked')
  ) {
    throw new DomainError('SESSION_REVOKED');
  }
  return { accountId, sessionId, accessState: row.access_state, language: row.language === 'en' ? 'en' : 'he' };
}

/** What the request claims: an account route, or a branch route with the raw `X-Acting-Role` value. */
export type BranchClaim = { kind: 'account' } | { kind: 'branch'; branchId: string; role: string | undefined };

/**
 * The whole pre-route in one transaction: the session fence (`SESSION_REVOKED` throws, so it rolls back as it always
 * did), the sliding touch, the branch organization and the role check. A refusal after the fence is returned, not
 * thrown, so the registration and the touch still commit; the caller throws it. Refusal order: recovery, claim errors,
 * unknown branch, then the role check's reasons. Two migration comments on lock order (`20261108000100`,
 * `20261108000600`) call this step by its old name, `resolveSession`.
 */
export async function resolveRequest(
  db: Db,
  token: VerifiedToken,
  claim: BranchClaim,
  method: string,
  path: string,
): Promise<{ session: SessionInfo; actor: ActorContext; refused: ErrorCode | null }> {
  const { sub: accountId, sessionId } = token;
  return withAccount(db, accountId, async (tx) => {
    const session = await fence(tx, token);
    const viewerLang = session.language;
    const accountActor: ActorContext = { accountId, sessionId, role: 'account', viewerLang };

    const role =
      claim.kind === 'branch' && claim.role !== undefined && BRANCH_ROLES.has(claim.role)
        ? (claim.role as BranchRole)
        : undefined;
    // branch_org casts to uuid, and a failing cast would abort the transaction and roll the registration back:
    // only ask for the organization when the id is a UUID and the role is valid (as before, nothing else called it).
    let orgId: string | null = null;
    if (claim.kind === 'branch' && role !== undefined && UUID.test(claim.branchId)) {
      const rows = await tx.execute<{ org: string | null }>(
        sql`select app.session_touch(${sessionId}::uuid), app.branch_org(${claim.branchId}::uuid) as org`,
      );
      orgId = rows[0]?.org ?? null;
    } else {
      await tx.execute(sql`select app.session_touch(${sessionId}::uuid)`);
    }

    const refuse = (code: ErrorCode, actor: ActorContext = accountActor) => ({ session, actor, refused: code });
    if (session.accessState === 'recovery_locked' && !isRecoveryAllowed(method, path)) {
      return refuse('RECOVERY_IN_PROGRESS');
    }
    if (claim.kind === 'account') return { session, actor: accountActor, refused: null };
    if (role === undefined) return refuse('ACTING_ROLE_REQUIRED');
    if (!UUID.test(claim.branchId) || orgId === null) return refuse('NOT_FOUND');

    const actor: ActorContext = { accountId, sessionId, role, orgId, branchId: claim.branchId, viewerLang };
    await tx.execute(sql`
      select set_config('app.session_id', ${sessionId}, true),
             set_config('app.acting_role', ${role}, true),
             set_config('app.org_id', ${orgId}, true),
             set_config('app.branch_id', ${claim.branchId}, true),
             set_config('app.viewer_lang', ${viewerLang}, true)`);
    const denied = await roleRefusal(tx, role);
    return denied === null ? { session, actor, refused: null } : refuse(denied, actor);
  });
}

/**
 * The allow decision is the Task 2 helpers (`actor_has_role`, `actor_member_id`). The extra read only
 * picks the error code for a denied role. Null means allowed. Staff order: access off, no phone, a different phone,
 * then `BRANCH_SIGNED_OUT` (a live grant and the marker is the only reason); member order: a hidden card, then
 * `BRANCH_SIGNED_OUT` (a live binding to a visible card), then ADMISSION_REQUIRED.
 */
async function roleRefusal(tx: Tx, role: BranchRole): Promise<ErrorCode | null> {
  if (role === 'member') {
    const rows = await tx.execute<{ ok: boolean; hidden: boolean; signed_out: boolean; bound: boolean }>(sql`
      select app.actor_member_id() is not null as ok, app.actor_member_hidden() as hidden,
             coalesce(app.actor_branch_signed_out(), false) as signed_out,
             exists (
               select 1 from app.member_auth_bindings b
               where b.organization_id = app.ctx_org() and b.branch_id = app.ctx_branch()
                 and b.account_id = app.ctx_account() and b.revoked_at is null
             ) as bound`);
    const m = rows[0];
    if (m?.ok === true) return null;
    // D500: the bound card was hidden when the number went to the branch's staff pool.
    if (m?.hidden === true) return 'MEMBER_NOW_STAFF';
    // S03: a live binding to a visible card, so the branch sign-out marker is the only thing left.
    return m?.signed_out === true && m.bound ? 'BRANCH_SIGNED_OUT' : 'ADMISSION_REQUIRED';
  }
  const allowed = await tx.execute<{ ok: boolean | null }>(sql`select app.actor_has_role(${role}) as ok`);
  if (allowed[0]?.ok === true) return null;
  // With a live grant the reason is access switched off (D499), then the phone (D202): none verified, then a different
  // one; otherwise a missing grant.
  const why = await tx.execute<{
    has_grant: boolean;
    access_off: boolean;
    account_phone: string | null;
    staff_phone: string | null;
    signed_out: boolean;
  }>(sql`
    select exists (
             select 1 from app.staff_role_grants g
             where g.staff_id = app.actor_staff_id()
               and g.organization_id = app.ctx_org() and g.branch_id = app.ctx_branch()
               and g.role = ${role} and g.revoked_at is null and g.can_read
           ) as has_grant,
           exists (
             select 1 from app.staff_branch_access_off o
             where o.staff_id = app.actor_staff_id() and o.organization_id = app.ctx_org() and o.branch_id = app.ctx_branch()
           ) as access_off,
           (select a.verified_phone_e164 from app.app_accounts a where a.id = app.ctx_account()) as account_phone,
           (select sm.phone_e164 from app.staff_members sm where sm.id = app.actor_staff_id()) as staff_phone,
           coalesce(app.actor_branch_signed_out(), false) as signed_out`);
  const r = why[0];
  if (r?.has_grant === true) {
    if (r.access_off) return 'STAFF_ACCESS_OFF';
    if (r.account_phone == null) return 'PHONE_NOT_VERIFIED';
    if (r.staff_phone !== r.account_phone) return 'STAFF_PHONE_MISMATCH';
    // S03: the grant is live, access is on and the phone is right, so a sign-out of this branch is the only reason left.
    if (r.signed_out) return 'BRANCH_SIGNED_OUT';
  }
  return 'STAFF_GRANT_REQUIRED';
}
