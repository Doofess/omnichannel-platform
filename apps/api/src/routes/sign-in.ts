import { randomUUID } from 'node:crypto';
import { PHONE_E164, SignInCodeBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withPublicWrite } from '../db/client.js';
import { jsonObject, parseBody, stringField } from '../http/body.js';
import { clientIp, ipDigest, ipKeyFrom } from '../http/client-ip.js';
import { RetryableError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { KEY as IDEMPOTENCY_KEY } from '../ops/idempotency.js';
import { codeDigest, unguessable } from '../verification/codes.js';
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
              ${codeDigest(deps.codeKey, id, code)}::bytea, ${codeDigest(deps.codeKey, id, unguessable())}::bytea,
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
        let send = row.send === true;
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

  return routes;
}
