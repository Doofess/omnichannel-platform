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
} from '../verification/challenges.js';
import type { CodeLocale } from '../verification/code-sender.js';
import { codeDigest, codeMatches, unguessable } from '../verification/codes.js';
import { ISSUE_COMMIT_MARGIN_MS, ISSUE_RESPONSE_FLOOR_MS, ISSUE_SEND_DEADLINE_MS } from '../verification/limits.js';

/**
 * Waits for a code send for at most `deadlineMs`. A failure or a timeout is logged, never answered (D181): an error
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
      console.error(JSON.stringify({ level: 'error', event: 'code_send_failed', code }));
      return 'failed' as const;
    },
  );
  try {
    if ((await Promise.race([outcome, late])) === 'late') {
      console.error(JSON.stringify({ level: 'error', event: 'code_send_slow', deadline_ms: deadlineMs }));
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
 * Attaching a phone number to the account. The API generates the code, stores only its keyed digest on the challenge
 * row (tied to the caller's account and session), has the CodeSender deliver it and checks the answer itself (D200).
 * It owns the attempt cap, the resend and hourly limits, and the account's verified phone. A correct code for the
 * challenge is the evidence for the bind. Mounted behind the auth and acting-role middleware.
 */
export function phoneChallengeRoutes(
  deps: Pick<AppDeps, 'codeSender' | 'codeKey' | 'newCode' | 'codeIssueFloorMs' | 'codeSendDeadlineMs'>,
): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/', async (c) => {
    const body = await jsonObject(c);
    const phone = stringField(body, 'phone_e164');
    // By hand rather than parseBody: a malformed number is PHONE_INVALID (not INVALID_REQUEST), judged before the
    // response floor starts. PhoneChallengeBody in @omni/api-contract describes the same body for clients.
    if (!PHONE_E164.test(phone)) throw new DomainError('PHONE_INVALID');
    // Every outcome (sent, not sent, limited, send failure, replay) takes the same least time (D181), and the send
    // may use only what is left of it, so a registered number never answers later than an unregistered one.
    const floor = deps.codeIssueFloorMs ?? ISSUE_RESPONSE_FLOOR_MS;
    const started = performance.now();
    const sendBudget = () => {
      const deadline = deps.codeSendDeadlineMs ?? ISSUE_SEND_DEADLINE_MS;
      if (floor <= 0) return deadline; // no floor (tests): only the fixed deadline
      return Math.min(deadline, floor - (performance.now() - started) - ISSUE_COMMIT_MARGIN_MS);
    };
    // The code made in `prepare` for the send in the main step; null when the number is sent nothing.
    let toSend: string | null = null;
    return atLeast(started, floor, () =>
      runIdempotent<unknown, Issued>(
        c,
        'phone_challenge.issue',
        { phone_e164: phone },
        async (tx, _op, issued) => {
          // D181: only a registered number is sent a code (decided in `prepare`). The response is identical either
          // way, including a failed or slow send; verifying an unsent challenge fails like a wrong code.
          if (toSend !== null) {
            const lang = await tx.execute<{ language: string }>(
              sql`select preferred_language as language from app.app_accounts where id = app.ctx_account()`,
            );
            const locale: CodeLocale = lang[0]?.language === 'en' ? 'en' : 'he';
            await sendQuietly(deps.codeSender.send(phone, toSend, locale), sendBudget());
          }
          return {
            status: 201,
            data: { challenge_id: issued.id, expires_at: issued.expiresAt, resend_after: issued.resendAfter },
          };
        },
        {
          prepare: async (tx) => {
            // D181 (pumping): the challenge row and every limit count any number, but only a number staff registered
            // (or recorded for staff) gets a real code. Any other gets the digest of a value no six-digit input can
            // equal, so verifying it fails exactly like a wrong code, and counts the same.
            const eligible = await tx.execute<{ ok: boolean }>(sql`select app.phone_code_eligible(${phone}) as ok`);
            const code = eligible[0]?.ok === true ? deps.newCode() : null;
            const issued = await startChallenge(tx, {
              purpose: 'phone_attach',
              phoneE164: phone,
              codeDigestFor: (id) => codeDigest(deps.codeKey, id, code ?? unguessable()),
            });
            toSend = code;
            return issued;
          },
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
        // The same constant-time comparison for every challenge. A challenge whose number was sent nothing holds the
        // digest of a value no input equals, so it is answered, and counted, as a wrong code (D181).
        if (!codeMatches(deps.codeKey, attempt.id, code, attempt.codeDigest)) throw new DomainError('CHALLENGE_INVALID');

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
        onReject: failVerify,
      },
    );
  });

  return routes;
}
