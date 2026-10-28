import { randomUUID } from 'node:crypto';
import {
  DesktopCodeBody,
  DesktopCodeStartBody,
  DesktopDeviceBody,
  DesktopQuickSessionBody,
  DesktopQuickStartBody,
  DesktopRevokeBody,
} from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { withActor, withPublicWrite, type Tx } from '../db/client.js';
import { deviceDigest, DESKTOP_DEVICE_TTL_SECONDS, newDeviceToken } from '../desktop/devices.js';
import { idParam, jsonObject, parseBody } from '../http/body.js';
import { RetryableError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { beginAttempt, failIssue, failVerify, markVerified, startChallenge, type Issued } from '../verification/challenges.js';
import { codeDigest, codeMatches } from '../verification/codes.js';
import {
  CHALLENGE_TTL_MS,
  ISSUE_COMMIT_MARGIN_MS,
  ISSUE_RESPONSE_FLOOR_MS,
  ISSUE_SEND_DEADLINE_MS,
  MAX_FAILED_CHECKS_PER_DAY,
  MAX_PER_HOUR,
  RESEND_AFTER_MS,
} from '../verification/limits.js';
import { atLeast, sendQuietly } from '../verification/send.js';

type DesktopDeps = Pick<
  AppDeps,
  'db' | 'codeSender' | 'codeKey' | 'newCode' | 'codeIssueFloorMs' | 'codeSendDeadlineMs' | 'sessionMinter' | 'now'
>;

interface Attempted {
  accountId: string;
  stored: Buffer | null;
}

/**
 * The account of the live device behind a token digest, or DESKTOP_DEVICE_UNKNOWN: one answer for a token that never
 * existed and for one that is dead (revoked, expired, replaced, or its account disabled, epoch-bumped or without a grant).
 */
async function liveDevice(tx: Tx, digest: Buffer): Promise<{ accountId: string; phone: string }> {
  const rows = await tx.execute<{ account_id: string; phone_e164: string }>(
    sql`select account_id, phone_e164 from app.desktop_device_find(${digest}::bytea)`,
  );
  const row = rows[0];
  if (row === undefined) throw new DomainError('DESKTOP_DEVICE_UNKNOWN');
  return { accountId: row.account_id, phone: row.phone_e164 };
}

/**
 * Desktop sign-in (plan 23, D250, D251, D255). A full sign-in proves a WhatsApp code on the session and then asks for a
 * device token; a remembered user signs in again with the token plus a fresh code, which mints a new Supabase session.
 * The first three routes need a session (account role); the last three are public and take the device token in the body.
 * Secrets (device token, access and refresh tokens, codes) never enter an idempotency record, a log or an error: the
 * routes that carry them are not recorded by `runIdempotent`, and their challenge state machine makes them single-use.
 */
export function desktopAuthRoutes(deps: DesktopDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const now = (): Date => deps.now?.() ?? new Date();

  // ---- with a session ------------------------------------------------------------------------------------------

  routes.post('/sign-in-challenges', async (c) => {
    const { locale } = parseBody(await jsonObject(c), DesktopCodeStartBody);
    // The same response floor and send budget as the phone route (D181).
    const floor = deps.codeIssueFloorMs ?? ISSUE_RESPONSE_FLOOR_MS;
    const started = performance.now();
    const sendBudget = () => {
      const deadline = deps.codeSendDeadlineMs ?? ISSUE_SEND_DEADLINE_MS;
      if (floor <= 0) return deadline;
      return Math.min(deadline, floor - (performance.now() - started) - ISSUE_COMMIT_MARGIN_MS);
    };
    let toSend: { phone: string; code: string } | null = null;
    return atLeast(started, floor, () =>
      runIdempotent<unknown, Issued>(
        c,
        'desktop_sign_in.issue',
        { locale },
        async (_tx, _op, issued) => {
          if (toSend !== null) await sendQuietly(deps.codeSender.send(toSend.phone, toSend.code, locale), sendBudget());
          return { status: 201, data: { challenge_id: issued.id, resend_after: issued.resendAfter } };
        },
        {
          prepare: async (tx) => {
            // A desktop code is for staff only (it is paid for): no challenge and no send for a member-only account.
            const granted = await tx.execute<{ granted: boolean | null }>(
              sql`select app.account_has_staff_grant(app.ctx_account()) as granted`,
            );
            if (granted[0]?.granted !== true) throw new DomainError('STAFF_GRANT_REQUIRED');
            const held = await tx.execute<{ phone: string | null }>(
              sql`select verified_phone_e164 as phone from app.app_accounts where id = app.ctx_account()`,
            );
            const phone = held[0]?.phone;
            if (phone == null) throw new DomainError('PHONE_NOT_VERIFIED');
            const code = deps.newCode();
            const issued = await startChallenge(tx, {
              purpose: 'desktop_sign_in',
              phoneE164: phone,
              codeDigestFor: (id) => codeDigest(deps.codeKey, id, code),
            });
            toSend = { phone, code };
            return issued;
          },
          onReject: failIssue,
        },
      ),
    );
  });

  routes.post('/sign-in-challenges/:id/verify', async (c) => {
    const id = idParam(c);
    const { code } = parseBody(await jsonObject(c), DesktopCodeBody);
    return runIdempotent(
      c,
      'desktop_sign_in.verify',
      { challenge_id: id, code },
      async (tx, _op, attempt) => {
        if (!codeMatches(deps.codeKey, attempt.id, code, attempt.codeDigest)) throw new DomainError('CHALLENGE_INVALID');
        await markVerified(tx, attempt.id);
        // The session proved a fresh code: a device token may be issued on it for the next ten minutes.
        await tx.execute(sql`select app.mark_session_assured()`);
        return { status: 200, data: { verified: true } };
      },
      {
        secretFields: ['code'],
        prepare: (tx) => beginAttempt(tx, id, 'desktop_sign_in'),
        onReject: failVerify,
      },
    );
  });

  // Not recorded for idempotency: the response carries the device token. A repeat issues a new token and replaces the old.
  routes.post('/devices', async (c) => {
    const { install_id } = parseBody(await jsonObject(c), DesktopDeviceBody);
    const token = newDeviceToken();
    const digest = deviceDigest(token);
    const rows = await withActor(deps.db, c.get('actor'), (tx) =>
      tx.execute<{ expires_at: string }>(sql`
        select expires_at::text as expires_at
          from app.desktop_device_issue(${install_id.toLowerCase()}::uuid, ${digest}::bytea,
                                        make_interval(secs => ${DESKTOP_DEVICE_TTL_SECONDS}))`),
    );
    const expires = rows[0]?.expires_at;
    if (expires === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
    return ok(c, { device_token: token, expires_at: new Date(expires).toISOString() }, { status: 201 });
  });

  // ---- without a session: the device token is the credential --------------------------------------------------

  routes.post('/quick-challenges', async (c) => {
    const body = parseBody(await jsonObject(c), DesktopQuickStartBody);
    const digest = deviceDigest(body.device_token);
    const id = randomUUID();
    const code = deps.newCode();
    const phone = await withPublicWrite(deps.db, async (tx) => {
      const device = await liveDevice(tx, digest);
      // Opens the challenge unless a limit holds. The limits are those of the session routes (D198), judged for the
      // device's account and phone with their locks held to the end of this transaction.
      const rows = await tx.execute<{ challenge_id: string | null; wait_seconds: number }>(sql`
        select challenge_id, wait_seconds
          from app.desktop_quick_start(${digest}::bytea, ${codeDigest(deps.codeKey, id, code)}::bytea,
                                       make_interval(secs => ${CHALLENGE_TTL_MS / 1000}),
                                       make_interval(secs => ${RESEND_AFTER_MS / 1000}),
                                       ${MAX_PER_HOUR}::int, ${MAX_FAILED_CHECKS_PER_DAY}::int, ${id}::uuid)`);
      const wait = Number(rows[0]?.wait_seconds ?? 0);
      if (wait > 0) throw new RetryableError('RATE_LIMITED', wait, 'Too many code requests');
      if (rows[0]?.challenge_id !== id) throw new DomainError('TEMPORARILY_UNAVAILABLE');
      return device.phone;
    });
    // Sent after the challenge has committed. A failed or slow send is logged, not answered; the user resends.
    await sendQuietly(deps.codeSender.send(phone, code, body.locale), deps.codeSendDeadlineMs ?? ISSUE_SEND_DEADLINE_MS);
    return ok(
      c,
      { challenge_id: id, resend_after: new Date(now().getTime() + RESEND_AFTER_MS).toISOString() },
      { status: 201 },
    );
  });

  routes.post('/quick-sessions', async (c) => {
    const body = parseBody(await jsonObject(c), DesktopQuickSessionBody);
    const digest = deviceDigest(body.device_token);
    const challengeId = body.challenge_id.toLowerCase();

    // 1. Count the attempt in a transaction of its own that commits whatever happens next.
    const attempt = await withPublicWrite(deps.db, async (tx): Promise<Attempted> => {
      const device = await liveDevice(tx, digest);
      const rows = await tx.execute<{ code_digest: Buffer | null; wait_seconds: number }>(sql`
        select code_digest, wait_seconds
          from app.desktop_quick_attempt(${challengeId}::uuid, ${digest}::bytea, ${MAX_FAILED_CHECKS_PER_DAY}::int)`);
      const wait = Number(rows[0]?.wait_seconds ?? 0);
      if (wait > 0) throw new RetryableError('RATE_LIMITED', wait, 'Too many code checks');
      return { accountId: device.accountId, stored: rows[0]?.code_digest ?? null };
    });

    // 2. The code, compared in constant time. A wrong code leaves the counted attempt and the open challenge as they are.
    if (!codeMatches(deps.codeKey, challengeId, body.code, attempt.stored)) throw new DomainError('CHALLENGE_INVALID');

    // 3. Mint a session outside any transaction. A failure leaves the challenge open and the token unchanged.
    if (deps.sessionMinter === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
    const session = await deps.sessionMinter.mint(attempt.accountId);

    // 4. Complete: the challenge becomes verified and the device moves to a new token. If this fails the minted
    // session is never returned, so it is revoked here (best effort) instead of being left on the server.
    const next = newDeviceToken();
    let deviceExpires: string | undefined;
    try {
      const done = await withPublicWrite(deps.db, (tx) =>
        tx.execute<{ expires_at: string }>(sql`
          select expires_at::text as expires_at
            from app.desktop_quick_complete(${challengeId}::uuid, ${digest}::bytea, ${deviceDigest(next)}::bytea,
                                            make_interval(secs => ${DESKTOP_DEVICE_TTL_SECONDS}))`),
      );
      deviceExpires = done[0]?.expires_at;
      if (deviceExpires === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
    } catch (err) {
      try {
        await deps.sessionMinter.revoke(session.access_token);
      } catch {
        console.error(JSON.stringify({ level: 'error', event: 'session_revoke_failed' }));
      }
      throw err;
    }
    return ok(c, {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: session.expires_at,
      device_token: next,
      device_expires_at: new Date(deviceExpires).toISOString(),
    });
  });

  routes.post('/devices/revoke', async (c) => {
    const { device_token } = parseBody(await jsonObject(c), DesktopRevokeBody);
    const rows = await withPublicWrite(deps.db, (tx) =>
      tx.execute<{ revoked: boolean }>(sql`select app.desktop_device_revoke(${deviceDigest(device_token)}::bytea) as revoked`),
    );
    return ok(c, { revoked: rows[0]?.revoked === true });
  });

  return routes;
}
