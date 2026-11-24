import { AdmissionCheckBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { branchOrg } from '../auth/actor.js';
import { waUrl } from '../booking/whatsapp.js';
import { jsonObject, parseBody } from '../http/body.js';
import { mapPgError, RetryableError } from '../http/problem.js';
import { runIdempotent } from '../ops/idempotency.js';

// One cap per account for every admission check, known branch or not, so reaching it says nothing about
// whether a branch id exists.
const CHECKS_PER_10_MIN = 10;
const RETRY_AFTER_SECONDS = 60;

interface Admission extends Record<string, unknown> {
  state: 'pending' | 'admitted' | 'revoked';
  member_id?: string;
  member_active?: boolean;
  branch_whatsapp_phone_e164: string | null;
}

/**
 * Phone admission (section 4.6, steps 3 to 5): the signed-in account asks to be admitted to a branch. The phone
 * checked is the account's own verified phone, read inside `app.admit_account`; the body names only the branch.
 * The organization is looked up from the branch to scope the request and is never returned. Mounted behind the
 * auth and acting-role middleware (an account route).
 */
export function admissionRoutes(deps: Pick<AppDeps, 'db'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/', async (c) => {
    const { branch_id: branchId } = parseBody(await jsonObject(c), AdmissionCheckBody);

    const account = c.get('actor');
    const orgId = await branchOrg(deps.db, account.accountId, branchId);
    // Role stays `account`; the branch only scopes the idempotency record. An unknown branch has no scope to
    // record, and it must not answer differently from a branch that simply does not know this phone: the
    // same preconditions run in SQL first, and the outcome is the same `pending`.
    if (orgId !== null) c.set('actor', { ...account, orgId, branchId });

    return runIdempotent(c, 'admission.check', { branch_id: branchId }, async (tx) => {
      // Counted before any lookup. The operation claim of this request is already recorded and counts itself.
      const recent = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from app.api_operations
        where request_principal_id = app.ctx_account() and operation_kind = 'admission.check'
          and created_at > now() - interval '10 minutes'`);
      if ((recent[0]?.n ?? 0) > CHECKS_PER_10_MIN) throw new RetryableError('RATE_LIMITED', RETRY_AFTER_SECONDS);

      let admission: Admission | undefined;
      try {
        // A savepoint, so the unknown-branch NOT_FOUND raised in SQL leaves the operation transaction usable.
        const rows = await tx.transaction((sp) =>
          sp.execute<{ r: Admission }>(sql`select app.admit_account(${branchId}::uuid) as r`),
        );
        admission = rows[0]?.r;
      } catch (err) {
        // A business rule raised in SQL becomes its section 6 code, so a known rejection is recorded.
        const mapped = mapPgError(err);
        if (orgId !== null || !(mapped instanceof DomainError) || mapped.code !== 'NOT_FOUND') throw mapped;
        admission = { state: 'pending', branch_whatsapp_phone_e164: null };
      }
      if (admission === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');

      // S03 part 2: with the answer settled, find the staff member's client cards in the other branches of their
      // organizations. A savepoint of its own, so a failure here cannot change or fail the answer; the count is not returned.
      try {
        await tx.transaction((sp) => sp.execute(sql`select app.admit_staff_client_branches()`));
      } catch {
        // the lookup is a convenience; the next sign-in's check tries again
      }

      const wa = admission.branch_whatsapp_phone_e164;
      const data: Record<string, unknown> = { state: admission.state };
      if (admission.state === 'admitted' && admission.member_id !== undefined) {
        data['member'] = { id: admission.member_id, branch_id: branchId, active: admission.member_active === true };
      }
      data['branch_whatsapp_url'] = wa === null ? null : waUrl(wa);
      return { status: 200, data };
    });
  });

  return routes;
}
