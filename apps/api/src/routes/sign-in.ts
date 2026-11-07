import { randomUUID } from 'node:crypto';
import { PHONE_E164, SignInCodeBody, SignInVerifyBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { findOrCreateAccount, mintAndRegister, toSessionTokens } from '../auth/sign-in-flow.js';
import { withPublicWrite } from '../db/client.js';
import { jsonObject, parseBody, stringField, UUID } from '../http/body.js';
import { clientIp, ipDigest, ipKeyFrom } from '../http/client-ip.js';
import { mapPgError, RetryableError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { KEY as IDEMPOTENCY_KEY } from '../ops/idempotency.js';
import { issueDeviceInTx, newDeviceToken } from '../desktop/devices.js';
import { codeDigest, codeMatches, unguessable } from '../verification/codes.js';
import {
  CHALLENGE_TTL_MS,
  ISSUE_COMMIT_MARGIN_MS,
  ISSUE_RESPONSE_FLOOR_MS,
  ISSUE_SEND_DEADLINE_MS,
  MAX_FAILED_CHECKS_PER_DAY,
  MAX_PER_HOUR,
  RESEND_AFTER_MS,
} from '../verification/limits.js';
import { limitsFor, spendPublicBudget, takePublicLimit } from '../verification/public-limits.js';
import { atLeast, sendQuietly } from '../verification/send.js';

/**
 * Phone sign-in, before any account exists. Nothing here reads a session: the routes are on the public allowlist and
 * the limits (per address, global, per phone) stand in for the account. Eligibility is decided in SQL after every
 * limit, so every well-formed number gets the same status and body keys (D181).
 */
export function signInRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const limits = limitsFor(deps);
  const ipKey = ipKeyFrom(deps.env);

  routes.post('/codes', async (c) => {
    const raw = await jsonObject(c);
    // By hand rather than through the schema: a malformed number is PHONE_INVALID (not INVALID_REQUEST), judged
    // before the response floor starts.
    const phone = stringField(raw, 'phone_e164');
    if (!PHONE_E164.test(phone)) throw new DomainError('PHONE_INVALID');
    // The Idempotency-Key header is the replay key of the challenge (together with the install), not a recorded
    // operation: this route is public and its answer must never be stored.
    const clientKey = c.req.header('idempotency-key');
    if (clientKey === undefined || !IDEMPOTENCY_KEY.test(clientKey)) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED');
    const body = parseBody(raw, SignInCodeBody);

    const floor = deps.codeIssueFloorMs ?? ISSUE_RESPONSE_FLOOR_MS;
    const started = performance.now();
    const sendBudget = () => {
      const deadline = deps.codeSendDeadlineMs ?? ISSUE_SEND_DEADLINE_MS;
      if (floor <= 0) return deadline; // no floor (tests): only the fixed deadline
      return Math.min(deadline, floor - (performance.now() - started) - ISSUE_COMMIT_MARGIN_MS);
    };

    return atLeast(started, floor, async () => {
      const id = randomUUID();
      const code = deps.newCode();
      const ip = ipDigest(ipKey, clientIp(c));
      const outcome = await withPublicWrite(deps.db, async (tx) => {
        await takePublicLimit(tx, limits.codeIpHour, ip);
        await takePublicLimit(tx, limits.codeIpDay, ip);
        try {
          await takePublicLimit(tx, limits.codeGlobalHour, Buffer.alloc(1));
        } catch (err) {
          if (err instanceof RetryableError) console.error(JSON.stringify({ level: 'error', event: 'sign_in_global_cap' }));
          throw err;
        }

        // A store-review number (REVIEW_LOGINS, and the operator's app.review_phones) whose rows are all in demo
        // organizations is given its fixed code instead of a generated one and is sent nothing. The database decides; the limits above and the answer below are the same
        // as for any number (D181). The fixed code only ever leaves here as a digest.
        let reviewCode: string | null = null;
        const listed = deps.env.REVIEW_LOGINS?.find((e) => e.phone_e164 === phone);
        if (listed !== undefined) {
          const [verdict] = await tx.execute<{ ok: boolean }>(sql`select app.sign_in_review_phone_ok(${phone}) as ok`);
          if (verdict?.ok === true) reviewCode = listed.code;
        }

        const rows = await tx.execute<{
          challenge_id: string | null;
          expires_at: string | null;
          resend_after: string | null;
          wait_seconds: number;
          send: boolean;
        }>(sql`
          select challenge_id, expires_at::text as expires_at, resend_after::text as resend_after, wait_seconds, send
            from app.sign_in_code_start(
              ${id}::uuid, ${phone}, ${body.client}, ${body.install_id.toLowerCase()}::uuid, ${clientKey}::text,
              ${codeDigest(deps.codeKey, id, reviewCode ?? code)}::bytea, ${codeDigest(deps.codeKey, id, unguessable())}::bytea,
              ${ip}::bytea, make_interval(secs => ${CHALLENGE_TTL_MS / 1000}), make_interval(secs => ${RESEND_AFTER_MS / 1000}),
              ${MAX_PER_HOUR}::int, ${MAX_FAILED_CHECKS_PER_DAY}::int)`);
        const row = rows[0];
        const wait = Number(row?.wait_seconds ?? 0);
        // The wait leaves the transaction instead of throwing, so the address limits taken above still count.
        if (wait > 0) return { wait } as const;
        if (row?.challenge_id == null || row.expires_at == null || row.resend_after == null) {
          throw new DomainError('TEMPORARILY_UNAVAILABLE');
        }

        // The daily send budget is spent only for a code that is really sent. Past it the answer stays the same 201.
        let send = row.send === true && reviewCode === null;
        if (send) {
          const used = await spendPublicBudget(tx, limits.sendGlobalDay, Buffer.alloc(1));
          if (used === null) {
            send = false;
          } else if (used === Math.ceil(limits.sendGlobalDay.max / 2) || used === limits.sendGlobalDay.max) {
            console.warn(JSON.stringify({ level: 'warn', event: 'sign_in_send_budget', used, max: limits.sendGlobalDay.max }));
          }
        }
        return {
          wait: 0,
          send,
          issued: {
            challenge_id: row.challenge_id,
            expires_at: new Date(row.expires_at).toISOString(),
            resend_after: new Date(row.resend_after).toISOString(),
          },
        } as const;
      });
      if (!('issued' in outcome)) throw new RetryableError('RATE_LIMITED', outcome.wait, 'Too many code requests');

      // Sent after the challenge has committed. A failed or slow send is logged, not answered; the person resends.
      if (outcome.send) await sendQuietly(deps.codeSender.send(phone, code, body.locale), sendBudget());
      return ok(c, outcome.issued, { status: 201 });
    });
  });

  // The refusals of the account lookup. Each one spends the challenge first, so the same code cannot be tried again.
  const REFUSALS: ReadonlySet<string> = new Set(['ACCOUNT_DISABLED', 'RECOVERY_IN_PROGRESS', 'DESK_SIGN_IN_REQUIRED']);

  routes.post('/codes/:id/verify', async (c) => {
    const rawId = c.req.param('id');
    if (!UUID.test(rawId)) throw new DomainError('CHALLENGE_INVALID');
    const id = rawId.toLowerCase();
    const body = parseBody(await jsonObject(c), SignInVerifyBody);
    if (deps.sessionMinter === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
    const install = body.install_id.toLowerCase();

    // The address limit is taken in a transaction of its own, so a refused guess still counts.
    await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.checkIpHour, ipDigest(ipKey, clientIp(c))));

    // 1. Count the attempt in a transaction that commits whatever the code turns out to be.
    const attempt = await withPublicWrite(deps.db, async (tx) => {
      const rows = await tx.execute<{ code_digest: Buffer | null; phone_e164: string; client: string; wait_seconds: number }>(sql`
        select code_digest, phone_e164, client, wait_seconds
          from app.sign_in_code_attempt(${id}::uuid, ${install}::uuid, ${MAX_FAILED_CHECKS_PER_DAY}::int)`);
      return rows[0];
    });
    if (attempt === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
    if (Number(attempt.wait_seconds) > 0) throw new RetryableError('RATE_LIMITED', Number(attempt.wait_seconds), 'Too many code checks');

    // 2. The code, compared in constant time. A wrong code leaves the counted attempt and the open challenge as they are.
    if (!codeMatches(deps.codeKey, id, body.code, attempt.code_digest)) throw new DomainError('CHALLENGE_INVALID');
    // A correct code gives its attempt back, in a transaction of its own, so a later Auth or mint failure costs the person nothing.
    await withPublicWrite(deps.db, (tx) => tx.execute(sql`select app.sign_in_code_matched(${id}::uuid, ${install}::uuid)`));

    // 3. The account. A disabled, recovery-locked or dormant one refuses after the challenge is spent.
    let accountId: string;
    try {
      accountId = await findOrCreateAccount(deps, attempt.phone_e164, async (tx, newAccount) => {
        const rows = await tx.execute<{ account: string }>(sql`select app.sign_in_bind(${attempt.phone_e164}, ${newAccount}::uuid) as account`);
        const account = rows[0]?.account;
        if (account === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
        return account;
      });
    } catch (err) {
      const refusal = err instanceof DomainError ? err : mapPgError(err);
      if (REFUSALS.has(refusal.code)) {
        await withPublicWrite(deps.db, (tx) => tx.execute(sql`select app.sign_in_consume(${id}::uuid)`));
        throw refusal;
      }
      throw err;
    }

    // 4. The session. A mint failure leaves the challenge open, so the person retries with the same code; a failed
    // registration revokes the session just minted, and the challenge is spent in the same transaction as the session.
    // A Windows sign-in also remembers the PC: the device is issued in the same transaction, so either both exist or neither.
    const device = attempt.client === 'windows' ? { token: newDeviceToken(), expiresAt: '' } : null;
    const minted = await mintAndRegister(deps, accountId, async (tx, sessionId) => {
      await tx.execute(sql`select app.sign_in_complete(${id}::uuid, ${accountId}::uuid, ${sessionId}::uuid)`);
      if (device !== null) device.expiresAt = await issueDeviceInTx(tx, accountId, sessionId, install, device.token);
    });
    const out: Record<string, unknown> = {
      session: toSessionTokens(minted, (deps.now?.() ?? new Date()).getTime()),
      account_id: accountId,
    };
    if (device !== null) out['device'] = { device_token: device.token, expires_at: device.expiresAt };
    return ok(c, out);
  });

  return routes;
}
