import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withAccount, type Db } from '../db/client.js';
import { timed } from '../obs/timing.js';
import { isRecoveryAllowed, resolveRequest, type BranchClaim } from './session.js';

export type { ActorContext } from '../db/client.js';
export { isRecoveryAllowed };

const BEARER = /^Bearer +(\S+)$/i;
const BRANCH_ROUTE = /^\/api\/v1\/branches\/([^/]+)(?:\/|$)/;

/** The organization of a branch, or null. Never sent to a client. */
export async function branchOrg(db: Db, accountId: string, branchId: string): Promise<string | null> {
  return withAccount(db, accountId, async (tx) => {
    const rows = await tx.execute<{ org: string | null }>(sql`select app.branch_org(${branchId}::uuid) as org`);
    return rows[0]?.org ?? null;
  });
}

/**
 * The guard in front of every authenticated route: verifies the bearer token, then runs the session fence, the branch
 * organization and the role check in one transaction (`resolveRequest`), and sets `c.var.session` and `c.var.actor`.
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
