import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { branchOrg } from '../auth/actor.js';
import { jsonObject, stringField, UUID } from '../http/body.js';
import { mapPgError } from '../http/problem.js';
import { runIdempotent } from '../ops/idempotency.js';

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
    const body = await jsonObject(c);
    if (Object.keys(body).some((k) => k !== 'branch_id')) throw new DomainError('INVALID_REQUEST');
    const branchId = stringField(body, 'branch_id');
    if (!UUID.test(branchId)) throw new DomainError('INVALID_REQUEST');

    const account = c.get('actor');
    const orgId = await branchOrg(deps.db, account.accountId, branchId);
    if (orgId === null) throw new DomainError('NOT_FOUND');
    // Role stays `account`; the branch only scopes the idempotency record.
    c.set('actor', { ...account, orgId, branchId });

    return runIdempotent(c, 'admission.check', { branch_id: branchId }, async (tx) => {
      let admission: Admission | undefined;
      try {
        const rows = await tx.execute<{ r: Admission }>(sql`select app.admit_account(${branchId}::uuid) as r`);
        admission = rows[0]?.r;
      } catch (err) {
        // A business rule raised in SQL becomes its section 6 code, so a known rejection is recorded.
        throw mapPgError(err);
      }
      if (admission === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');

      const wa = admission.branch_whatsapp_phone_e164;
      const data: Record<string, unknown> = { state: admission.state };
      if (admission.state === 'admitted' && admission.member_id !== undefined) {
        data['member'] = { id: admission.member_id, branch_id: branchId, active: admission.member_active === true };
      }
      data['branch_whatsapp_url'] = wa === null ? null : `https://wa.me/${wa.replace(/^\+/, '')}`;
      return { status: 200, data };
    });
  });

  return routes;
}
