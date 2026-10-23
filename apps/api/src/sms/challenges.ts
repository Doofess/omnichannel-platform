import { DomainError, type ErrorCode } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import { RetryableError } from '../http/problem.js';
import { CHALLENGE_TTL_MS, MAX_ATTEMPTS, MAX_FAILED_CHECKS_PER_DAY, MAX_PER_HOUR, RESEND_AFTER_MS } from './limits.js';

export type Purpose = 'phone_attach' | 'staff_step_up';

/** What a verify call needs from its challenge row, after the attempt has been counted. */
export interface Attempt {
  id: string;
  attempts: number;
  maxAttempts: number;
  phoneE164: string;
  branchId: string | null;
  factorId: string | null;
  providerChallengeId: string | null;
}

export interface Issued {
  id: string;
  expiresAt: string;
  resendAfter: string;
}

/** Strips the leading plus: auth.users keeps numbers that way. */
export const bare = (phone: string): string => phone.replace(/^\+/, '');

const iso = (ts: string): string => new Date(ts).toISOString();

/**
 * The send gate and the new challenge row, in one transaction (the gate holds advisory locks until commit, so
 * two concurrent senders cannot both pass). Throws RATE_LIMITED with the wait, or PHONE_CHANGE_NOT_ALLOWED when the
 * account already holds a different verified number. Whether another account holds the number is not answered here
 * (it would be an unmetered lookup); verify answers PHONE_ALREADY_BOUND. The provider is not called here.
 */
export async function startChallenge(
  tx: Tx,
  input: { purpose: Purpose; phoneE164: string; branchId?: string },
): Promise<Issued> {
  if (input.purpose === 'phone_attach') {
    // A verified number is also where staff step-up codes go, so a session cannot swap it (recovery, D097).
    const held = await tx.execute<{ phone: string | null }>(
      sql`select verified_phone_e164 as phone from app.app_accounts where id = app.ctx_account()`,
    );
    const current = held[0]?.phone;
    if (current != null && current !== input.phoneE164) throw new DomainError('PHONE_CHANGE_NOT_ALLOWED');
  }
  const gate = await tx.execute<{ wait: number }>(
    sql`select app.sms_issue_wait(${input.purpose}, ${input.phoneE164}, ${MAX_PER_HOUR}) as wait`,
  );
  let wait = Number(gate[0]?.wait ?? 0);
  if (input.purpose === 'phone_attach') {
    // A number paused by the failed-check cap gets no new, useless paid codes either (D198).
    const checks = await tx.execute<{ wait: number }>(
      sql`select app.sms_phone_check_wait(${input.phoneE164}, ${MAX_FAILED_CHECKS_PER_DAY}::int) as wait`,
    );
    wait = Math.max(wait, Number(checks[0]?.wait ?? 0));
  }
  if (wait > 0) throw new RetryableError('RATE_LIMITED', wait, 'Too many SMS requests');

  const rows = await tx.execute<{ id: string; expires_at: string; resend_after: string }>(sql`
    insert into app.sms_challenges
      (account_id, session_id, purpose, branch_id, phone_e164, max_attempts, expires_at, resend_after)
    values (app.ctx_account(), app.ctx_session(), ${input.purpose}, ${input.branchId ?? null}::uuid,
            ${input.phoneE164}, ${MAX_ATTEMPTS},
            now() + make_interval(secs => ${CHALLENGE_TTL_MS / 1000}),
            now() + make_interval(secs => ${RESEND_AFTER_MS / 1000}))
    returning id, expires_at::text as expires_at, resend_after::text as resend_after`);
  const row = rows[0];
  if (row === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
  return { id: row.id, expiresAt: iso(row.expires_at), resendAfter: iso(row.resend_after) };
}

/** Records what the provider returned. The expiry only ever moves earlier (the row guard enforces it too). */
export async function recordProvider(
  tx: Tx,
  id: string,
  p: { factorId?: string; providerChallengeId?: string; expiresAt?: string },
): Promise<string> {
  const rows = await tx.execute<{ expires_at: string }>(sql`
    update app.sms_challenges
    set provider_factor_id = coalesce(${p.factorId ?? null}, provider_factor_id),
        provider_challenge_id = coalesce(${p.providerChallengeId ?? null}, provider_challenge_id),
        expires_at = least(expires_at, coalesce(${p.expiresAt ?? null}::timestamptz, expires_at))
    where id = ${id}::uuid and state = 'open'
    returning expires_at::text as expires_at`);
  if (rows[0] === undefined) throw new DomainError('CHALLENGE_EXPIRED');
  return iso(rows[0].expires_at);
}

/**
 * Counts one code check before the provider is asked, in a transaction of its own that commits whatever happens
 * next. A missing row, a row of another account or session (hidden by RLS) and a row of the other purpose are
 * NOT_FOUND. A challenge that is not open, has expired or has used all its attempts is CHALLENGE_EXPIRED. The
 * conditional update is the cap: concurrent checks queue on the row, so at most max_attempts get through.
 */
export async function beginAttempt(tx: Tx, id: string, purpose: Purpose): Promise<Attempt> {
  const seen = await tx.execute<{ purpose: string }>(
    sql`select purpose from app.sms_challenges where id = ${id}::uuid`,
  );
  if (seen[0] === undefined || seen[0].purpose !== purpose) throw new DomainError('NOT_FOUND');
  // The per-number failed-check cap (D198). It takes the per-phone lock, held to the end of this transaction, so
  // the check below and the increment that follows are one step: concurrent checks cannot all slip under the cap.
  const gate = await tx.execute<{ wait: number }>(
    sql`select app.sms_check_wait(${id}::uuid, ${MAX_FAILED_CHECKS_PER_DAY}::int) as wait`,
  );
  const wait = Number(gate[0]?.wait ?? 0);
  if (wait > 0) throw new RetryableError('RATE_LIMITED', wait, 'Too many code checks');
  const rows = await tx.execute<{
    id: string;
    attempts: number;
    max_attempts: number;
    phone_e164: string;
    branch_id: string | null;
    provider_factor_id: string | null;
    provider_challenge_id: string | null;
  }>(sql`
    update app.sms_challenges
    set attempts = attempts + 1
    where id = ${id}::uuid and purpose = ${purpose} and state = 'open'
      and expires_at > now() and attempts < max_attempts
    returning id, attempts, max_attempts, phone_e164, branch_id, provider_factor_id, provider_challenge_id`);
  const r = rows[0];
  if (r === undefined) throw new DomainError('CHALLENGE_EXPIRED');
  return {
    id: r.id,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
    phoneE164: r.phone_e164,
    branchId: r.branch_id,
    factorId: r.provider_factor_id,
    providerChallengeId: r.provider_challenge_id,
  };
}

/** open to verified, once. A challenge already used or failed is CHALLENGE_EXPIRED. */
export async function markVerified(tx: Tx, id: string): Promise<void> {
  const rows = await tx.execute<{ id: string }>(
    sql`update app.sms_challenges set state = 'verified' where id = ${id}::uuid and state = 'open' returning id`,
  );
  if (rows[0] === undefined) throw new DomainError('CHALLENGE_EXPIRED');
}

/** open to failed; a no-op on a challenge that is already terminal. */
export async function markFailed(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`update app.sms_challenges set state = 'failed' where id = ${id}::uuid and state = 'open'`);
}

/** A send that is rejected ends its challenge: it was never delivered, or must not be tried again. */
export async function failIssue(tx: Tx, _err: DomainError, issued: Issued | undefined): Promise<void> {
  if (issued !== undefined) await markFailed(tx, issued.id);
}

const KEEP_OPEN: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['RATE_LIMITED']);

/**
 * A rejected check ends the challenge, except a wrong code with attempts left (the user may try again) and a
 * rate limit (not a verdict on the code: the provider's, or the per-number cap of beginAttempt). A check whose
 * outcome is unknown (SMS_UNAVAILABLE, a timeout) ends it too: the provider may have approved the code, so the
 * user asks for a new one (D198).
 */
export async function failVerify(tx: Tx, err: DomainError, attempt: Attempt | undefined): Promise<void> {
  if (attempt === undefined || KEEP_OPEN.has(err.code)) return;
  if (err.code === 'CHALLENGE_INVALID' && attempt.attempts < attempt.maxAttempts) return;
  await markFailed(tx, attempt.id);
}
