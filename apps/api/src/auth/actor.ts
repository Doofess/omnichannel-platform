import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withAccount, withActor, type ActorContext, type Db } from '../db/client.js';
import { timed } from '../obs/timing.js';
import {
  BRANCH_ROLES,
  UUID,
  isRecoveryAllowed,
  resolveRequest,
  resolveSession,
  type BranchClaim,
  type BranchRole,
} from './session.js';

export type { ActorContext } from '../db/client.js';
export { isRecoveryAllowed };

const BEARER = /^Bearer +(\S+)$/i;
const BRANCH_ROUTE = /^\/api\/v1\/branches\/([^/]+)(?:\/|$)/;

/**
 * Verifies the bearer token, applies the session fence and sets `c.var.session`. Mount it on every
 * authenticated route (everything except `/auth/configuration`).
 */
export function authMiddleware(deps: Pick<AppDeps, 'db' | 'verifyJwt'>): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const match = BEARER.exec(c.req.header('authorization') ?? '');
    if (match?.[1] === undefined) throw new DomainError('UNAUTHENTICATED');
    const verified = await timed('verify', () => deps.verifyJwt(match[1] as string));
    const session = await timed('session', () => resolveSession(deps.db, verified));
    if (session.accessState === 'recovery_locked' && !isRecoveryAllowed(c.req.method, c.req.path)) {
      throw new DomainError('RECOVERY_IN_PROGRESS');
    }
    c.set('session', session);
    await next();
  };
}

/** The organization of a branch, or null. Never sent to a client. */
export async function branchOrg(db: Db, accountId: string, branchId: string): Promise<string | null> {
  return withAccount(db, accountId, async (tx) => {
    const rows = await tx.execute<{ org: string | null }>(sql`select app.branch_org(${branchId}::uuid) as org`);
    return rows[0]?.org ?? null;
  });
}

/**
 * The allow decision is the Task 2 helpers (`actor_has_role`, `actor_member_id`). The extra read only
 * picks the error code for a denied staff role.
 */
async function assertRole(db: Db, ctx: ActorContext & { role: BranchRole }): Promise<void> {
  const role = ctx.role;
  await withActor(db, ctx, async (tx) => {
    if (role === 'member') {
      const rows = await tx.execute<{ ok: boolean }>(sql`select app.actor_member_id() is not null as ok`);
      if (rows[0]?.ok !== true) throw new DomainError('ADMISSION_REQUIRED');
      return;
    }
    const allowed = await tx.execute<{ ok: boolean | null }>(sql`select app.actor_has_role(${role}) as ok`);
    if (allowed[0]?.ok === true) return;
    // With a live grant the reason is the phone (D202): none verified, then a different one; otherwise a missing grant.
    const why = await tx.execute<{ has_grant: boolean; account_phone: string | null; staff_phone: string | null }>(sql`
      select exists (
               select 1 from app.staff_role_grants g
               where g.staff_id = app.actor_staff_id()
                 and g.organization_id = app.ctx_org() and g.branch_id = app.ctx_branch()
                 and g.role = ${role} and g.revoked_at is null and g.can_read
             ) as has_grant,
             (select a.verified_phone_e164 from app.app_accounts a where a.id = app.ctx_account()) as account_phone,
             (select sm.phone_e164 from app.staff_members sm where sm.id = app.actor_staff_id()) as staff_phone`);
    const r = why[0];
    if (r?.has_grant === true) {
      if (r.account_phone == null) throw new DomainError('PHONE_NOT_VERIFIED');
      if (r.staff_phone !== r.account_phone) throw new DomainError('STAFF_PHONE_MISMATCH');
    }
    throw new DomainError('STAFF_GRANT_REQUIRED');
  });
}

/**
 * Sets `c.var.actor`. Account routes act as `account` with no org or branch. Branch routes need exactly
 * one `X-Acting-Role`; the org comes from the branch, never from a header. Run after `authMiddleware`.
 */
export function actingRoleMiddleware(deps: Pick<AppDeps, 'db'>): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { accountId, sessionId, language: viewerLang } = c.get('session');
    const branch = BRANCH_ROUTE.exec(c.req.path);
    if (branch?.[1] === undefined) {
      c.set('actor', { accountId, sessionId, role: 'account', viewerLang });
      return next();
    }
    const claimed = c.req.header('x-acting-role');
    if (claimed === undefined || !BRANCH_ROLES.has(claimed)) throw new DomainError('ACTING_ROLE_REQUIRED');
    const role = claimed as BranchRole;
    const branchId = branch[1];
    if (!UUID.test(branchId)) throw new DomainError('NOT_FOUND');
    const orgId = await timed('branch', () => branchOrg(deps.db, accountId, branchId));
    if (orgId === null) throw new DomainError('NOT_FOUND');
    const actor = { accountId, sessionId, role, orgId, branchId, viewerLang };
    await timed('role', () => assertRole(deps.db, actor));
    c.set('actor', actor);
    return next();
  };
}

/**
 * The guard in front of every authenticated route: verifies the bearer token, then runs the session fence, the branch
 * organization and the role check in one transaction (`resolveRequest`), and sets `c.var.session` and `c.var.actor`.
 * It replaces `authMiddleware` + `actingRoleMiddleware` on the hot path with the same refusals in the same order.
 */
export function authAndActorMiddleware(deps: Pick<AppDeps, 'db' | 'verifyJwt'>): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const match = BEARER.exec(c.req.header('authorization') ?? '');
    if (match?.[1] === undefined) throw new DomainError('UNAUTHENTICATED');
    const verified = await timed('verify', () => deps.verifyJwt(match[1] as string));
    const branch = BRANCH_ROUTE.exec(c.req.path);
    const claim: BranchClaim =
      branch?.[1] === undefined
        ? { kind: 'account' }
        : { kind: 'branch', branchId: branch[1], role: c.req.header('x-acting-role') };
    const { session, actor, refused } = await timed('pre', () =>
      resolveRequest(deps.db, verified, claim, c.req.method, c.req.path),
    );
    if (refused !== null) throw new DomainError(refused);
    c.set('session', session);
    c.set('actor', actor);
    await next();
  };
}
