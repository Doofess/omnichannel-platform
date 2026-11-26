import { PHONE_E164, RecoveryBody, type RecoveryStarted } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { requirePermission } from '../auth/permissions.js';
import { jsonObject, parseBody, stringField } from '../http/body.js';
import { runIdempotent } from '../ops/idempotency.js';

// Account recovery after a number change (D097 as revised, plan P1 Task 6). A manager, after checking the person's ID in
// person, moves a member or a staff member to a new number. The phone rows move at once and the old account loses its
// sessions; it is bound to the new number only by the person's next code or desk sign-in, which completes the recovery.

export function recoveryRoutes(_deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/branches/:branch_id/recoveries', async (c) => {
    const actor = c.get('actor');
    requirePermission(actor.role, 'accounts.recover', 'STAFF_GRANT_REQUIRED');
    const raw = await jsonObject(c);
    // By hand first, as at staff creation: a malformed number is PHONE_INVALID, not a field error.
    if (!PHONE_E164.test(stringField(raw, 'new_phone_e164'))) throw new DomainError('PHONE_INVALID');
    const body = parseBody(raw, RecoveryBody);
    return runIdempotent(c, 'accounts.recover', body, async (tx) => {
      const rows = await tx.execute<{ r: RecoveryStarted }>(
        sql`select app.account_recover(${body.member_id}::uuid, ${body.staff_id}::uuid, ${body.new_phone_e164}, ${body.reason}, ${body.id_checked}::boolean) as r`,
      );
      return { status: 201, data: rows[0]!.r };
    });
  });

  return routes;
}
