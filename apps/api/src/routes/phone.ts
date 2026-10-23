import { PHONE_E164, PhoneVerifyBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { idParam, jsonObject, parseBody, stringField } from '../http/body.js';
import { runIdempotent } from '../ops/idempotency.js';
import {
  beginAttempt,
  failIssue,
  failVerify,
  markVerified,
  startChallenge,
  type Attempt,
  type Issued,
} from '../sms/challenges.js';
import type { SmsLocale } from '../sms/verify-client.js';
import { ISSUE_COMMIT_MARGIN_MS, ISSUE_RESPONSE_FLOOR_MS, ISSUE_SEND_DEADLINE_MS } from '../sms/limits.js';

/**
 * Waits for a provider send for at most `deadlineMs`. A failure or a timeout is logged, never answered (D181): an error
 * only a registered number can produce would tell the caller that the number is registered. The user resends.
 */
async function sendQuietly(send: Promise<void>, deadlineMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), Math.max(0, deadlineMs));
  });
  const outcome = send.then(
    () => 'sent' as const,
    (err: unknown) => {
      const code = err instanceof DomainError ? err.code : 'UNEXPECTED';
      console.error(JSON.stringify({ level: 'error', event: 'sms_send_failed', code }));
      return 'failed' as const;
    },
  );
  try {
    if ((await Promise.race([outcome, late])) === 'late') {
      console.error(JSON.stringify({ level: 'error', event: 'sms_send_slow', deadline_ms: deadlineMs }));
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `fn`, then waits until `ms` have passed since `started`, whether it returned or threw. The wait comes after the
 * transaction has finished, so no connection is held while waiting. */
async function atLeast<T>(started: number, ms: number, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    const rest = ms - (performance.now() - started);
    if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
  }
}

/**
 * Attaching a phone number to the account. Twilio Verify sends and checks the code (D197); the API owns the
 * challenge row (tied to the caller's account and session), the attempt cap, the resend and hourly limits, and the
 * account's verified phone. The provider's approval of the code for the challenge's number is the evidence for the
 * bind. Mounted behind the auth and acting-role middleware.
 */
export function phoneChallengeRoutes(deps: Pick<AppDeps, 'verify' | 'smsIssueFloorMs' | 'smsSendDeadlineMs'>): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/', async (c) => {
    const body = await jsonObject(c);
    const phone = stringField(body, 'phone_e164');
    // By hand rather than parseBody: a malformed number is PHONE_INVALID (not INVALID_REQUEST), judged before the
    // response floor starts. PhoneChallengeBody in @omni/api-contract describes the same body for clients.
    if (!PHONE_E164.test(phone)) throw new DomainError('PHONE_INVALID');
    // Every outcome (sent, not sent, limited, provider failure, replay) takes the same least time (D181), and the send
    // may use only what is left of it, so a registered number never answers later than an unregistered one.
    const floor = deps.smsIssueFloorMs ?? ISSUE_RESPONSE_FLOOR_MS;
    const started = performance.now();
    const sendBudget = () => {
      const deadline = deps.smsSendDeadlineMs ?? ISSUE_SEND_DEADLINE_MS;
      if (floor <= 0) return deadline; // no floor (tests): only the fixed deadline
      return Math.min(deadline, floor - (performance.now() - started) - ISSUE_COMMIT_MARGIN_MS);
    };
    return atLeast(started, floor, () =>
      runIdempotent<unknown, Issued>(
        c,
        'phone_challenge.issue',
        { phone_e164: phone },
        async (tx, _op, issued) => {
          // D181 (SMS pumping): the challenge row and every limit count any number, but only a number staff
          // registered (or recorded for staff) is sent a code. The response is identical either way, including a
          // failed or slow send; verifying an unsent challenge fails like a wrong code.
          const eligible = await tx.execute<{ ok: boolean }>(sql`select app.phone_sms_eligible(${phone}) as ok`);
          if (eligible[0]?.ok === true) {
            const lang = await tx.execute<{ language: string }>(
              sql`select preferred_language as language from app.app_accounts where id = app.ctx_account()`,
            );
            const locale: SmsLocale = lang[0]?.language === 'en' ? 'en' : 'he';
            await sendQuietly(deps.verify.start(phone, locale).then(() => {}), sendBudget());
          }
          return {
            status: 201,
            data: { challenge_id: issued.id, expires_at: issued.expiresAt, resend_after: issued.resendAfter },
          };
        },
        {
          prepare: (tx) => startChallenge(tx, { purpose: 'phone_attach', phoneE164: phone }),
          onReject: failIssue,
        },
      ),
    );
  });

  routes.post('/:id/verify', async (c) => {
    const id = idParam(c);
    const { code } = parseBody(await jsonObject(c), PhoneVerifyBody);
    return runIdempotent<unknown, Attempt>(
      c,
      'phone_challenge.verify',
      { challenge_id: id, code },
      async (tx, _op, attempt) => {
        // The provider is always asked, so a number that never got a start answers in the same time as one that did.
        // For such a number Twilio has nothing pending and says so (CHALLENGE_EXPIRED); that must not be told apart
        // from a wrong code (D181), so it is answered, and counted, as one.
        try {
          await deps.verify.check(attempt.phoneE164, code);
        } catch (err) {
          if (err instanceof DomainError && err.code === 'CHALLENGE_EXPIRED') throw new DomainError('CHALLENGE_INVALID');
          throw err;
        }

        // Only a caller who proved the code (so controls the number) learns whether another account holds it.
        const bound = await tx.execute<{ bound: boolean }>(
          sql`select app.phone_bound_elsewhere(${attempt.phoneE164}) as bound`,
        );
        if (bound[0]?.bound === true) throw new DomainError('PHONE_ALREADY_BOUND');

        const held = await tx.execute<{ phone: string | null }>(
          sql`select verified_phone_e164 as phone from app.app_accounts where id = app.ctx_account()`,
        );
        const current = held[0]?.phone;
        if (current != null && current !== attempt.phoneE164) throw new DomainError('PHONE_CHANGE_NOT_ALLOWED');

        // One DEFINER function re-checks the held phone, binds the new one and moves the proof revision
        // for this session; the API role cannot write those columns itself.
        await markVerified(tx, attempt.id);
        await tx.execute(sql`select app.complete_phone_attach(${attempt.id}::uuid) as revision`);
        return { status: 200, data: { verified: true, next: 'admission' } };
      },
      {
        secretFields: ['code'],
        prepare: (tx) => beginAttempt(tx, id, 'phone_attach'),
        // A check with an unknown outcome is pinned to its key (and ends the challenge, see failVerify): D198.
        recordCodes: ['SMS_UNAVAILABLE'],
        onReject: failVerify,
      },
    );
  });

  return routes;
}
