import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import type { Tx } from '../db/client.js';
import { UUID, bearerToken, idParam, jsonObject, stringField } from '../http/body.js';
import { runIdempotent } from '../ops/idempotency.js';
import {
  beginAttempt,
  failIssue,
  failVerify,
  markVerified,
  recordProvider,
  startChallenge,
  type Attempt,
  type Issued,
} from '../sms/challenges.js';

const CODE = /^\d{6}$/;

async function requireGrant(tx: Tx, branchId: string): Promise<void> {
  const grants = await tx.execute<{ role: string }>(sql`select app.account_staff_grants(${branchId}::uuid) as role`);
  if (grants.length === 0) throw new DomainError('STAFF_GRANT_REQUIRED');
}

/**
 * Staff step-up by SMS. The challenge goes to the staff member's recorded phone (D167), which must equal the
 * account's verified phone, through a Supabase phone factor.
 * Supabase sends and checks the code. A success sets the session's staff assurance, which covers every
 * branch the account holds a live grant in. Mounted behind the auth and acting-role middleware.
 */
export function staffChallengeRoutes(deps: Pick<AppDeps, 'verify'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/', async (c) => {
    const body = await jsonObject(c);
    const branchId = stringField(body, 'branch_id');
    const method = stringField(body, 'method');
    if (!UUID.test(branchId) || (method !== 'sms' && method !== 'passkey')) throw new DomainError('INVALID_REQUEST');
    // Passkey assurance is not offered in the pilot; nothing else happens for it.
    if (method === 'passkey') throw new DomainError('AUTH_METHOD_UNAVAILABLE');
    const token = bearerToken(c);
    return runIdempotent<unknown, Issued & { phoneE164: string }>(
      c,
      'staff_challenge.issue',
      { branch_id: branchId, method },
      async (tx, _op, issued) => {
        const { factorId } = await deps.verify.ensurePhoneFactor(token, issued.phoneE164);
        const sent = await deps.verify.challengePhoneFactor(token, factorId);
        const expiresAt = await recordProvider(tx, issued.id, {
          factorId,
          providerChallengeId: sent.providerChallengeId,
          expiresAt: sent.expiresAt,
        });
        return { status: 201, data: { challenge_id: issued.id, method: 'sms', expires_at: expiresAt } };
      },
      {
        prepare: async (tx) => {
          await requireGrant(tx, branchId);
          const account = await tx.execute<{ phone: string | null; staff_phone: string | null }>(
            sql`select verified_phone_e164 as phone, app.account_staff_phone(${branchId}::uuid) as staff_phone
                  from app.app_accounts where id = app.ctx_account()`,
          );
          const verified = account[0]?.phone;
          if (verified == null) throw new DomainError('PHONE_NOT_VERIFIED');
          // D167: the code goes only to the phone a manager recorded for this staff member, and only when the
          // account verified that same phone. Judged here, before any provider call.
          const phone = account[0]?.staff_phone;
          if (phone == null || phone !== verified) throw new DomainError('STAFF_PHONE_MISMATCH');
          const issued = await startChallenge(tx, { purpose: 'staff_step_up', phoneE164: phone, branchId });
          return { ...issued, phoneE164: phone };
        },
        recordCodes: ['SMS_UNAVAILABLE'],
        onReject: failIssue,
      },
    );
  });

  routes.post('/:id/verify', async (c) => {
    const id = idParam(c);
    const body = await jsonObject(c);
    const code = stringField(body, 'sms_code');
    if (!CODE.test(code)) throw new DomainError('INVALID_REQUEST');
    const token = bearerToken(c);
    return runIdempotent<unknown, Attempt>(
      c,
      'staff_challenge.verify',
      { challenge_id: id, sms_code: code },
      async (tx, _op, attempt) => {
        // The grant is judged now, not when the code was sent.
        if (attempt.branchId === null) throw new DomainError('CHALLENGE_EXPIRED');
        await requireGrant(tx, attempt.branchId);
        // A challenge whose send never completed has nothing to check against.
        if (attempt.factorId === null || attempt.providerChallengeId === null) {
          throw new DomainError('CHALLENGE_EXPIRED');
        }
        const session = await deps.verify.verifyPhoneFactor(
          token,
          attempt.factorId,
          attempt.providerChallengeId,
          code,
        );
        await markVerified(tx, attempt.id);
        await tx.execute(sql`select app.complete_staff_step_up(${attempt.id}::uuid)`);
        return { status: 200, data: { staff_assured: true }, transient: { session } };
      },
      { secretFields: ['sms_code'], prepare: (tx) => beginAttempt(tx, id, 'staff_step_up'), onReject: failVerify },
    );
  });

  return routes;
}
