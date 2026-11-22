import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  DesktopQuickSessionBody,
  DesktopQuickStartBody,
  DesktopRevokeBody,
  PinBody,
  PinChangeBody,
  PinSessionBody,
} from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { mintAndRegister } from '../auth/sign-in-flow.js';
import { withActor, withPublicWrite, type Tx } from '../db/client.js';
import { deviceDigest, DESKTOP_DEVICE_TTL_SECONDS, newDeviceToken } from '../desktop/devices.js';
import { PIN_SALT_BYTES, pinDigest, pinPepperFrom, pinTooSimple } from '../desktop/pin.js';
import { idParam, jsonObject, parseBody } from '../http/body.js';
import { clientIp, ipDigest, ipKeyFrom, keyDigest } from '../http/client-ip.js';
import { PinInvalidError, RetryableError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { codeDigest, codeMatches } from '../verification/codes.js';
import {
  CHALLENGE_TTL_MS,
  ISSUE_SEND_DEADLINE_MS,
  MAX_FAILED_CHECKS_PER_DAY,
  MAX_PER_HOUR,
  RESEND_AFTER_MS,
} from '../verification/limits.js';
import { limitsFor, takePublicLimit } from '../verification/public-limits.js';
import { sendQuietly } from '../verification/send.js';

interface Attempted {
  accountId: string;
  stored: Buffer | null;
}

/** What `desktop_pin_change_attempt` reserves: the stored digest and salt to compare, and the tries left. */
type PinChangeAttempt = {
  account_id: string;
  pin_digest: Buffer;
  salt: Buffer;
  attempts_left: number;
};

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

/** D499: a person switched off in every branch they work in gets no code and no session from a remembered PC (the PC's device and PIN stay). */
async function refuseWhenAccessOff(tx: Tx, accountId: string): Promise<void> {
  const off = await tx.execute<{ off: boolean }>(sql`select app.account_staff_access_off(${accountId}::uuid) as off`);
  if (off[0]?.off === true) throw new DomainError('STAFF_ACCESS_OFF');
}

/**
 * The Windows app's own routes (plan 23, D250, D251, D255, D379). The first device token is issued by the phone sign-in
 * (sign-in.ts) and the desk sign-in; these routes keep the device after that. The first two need a session: the caller's
 * PIN and its change. The rest are public and take the device token in the body: the PIN-unlock code, the quick and PIN
 * sessions, and forgetting the device. Secrets (device token, access and refresh tokens, codes, PINs) never enter an
 * idempotency record, a log or an error: the routes that carry them are not recorded by `runIdempotent`, and their
 * challenge state machine makes them single-use.
 */
export function desktopAuthRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const limits = limitsFor(deps);
  const ipKey = ipKeyFrom(deps.env);
  const now = (): Date => deps.now?.() ?? new Date();

  // ---- with a session ------------------------------------------------------------------------------------------

  // The caller's own PIN. The session must have proved a WhatsApp or desk code in the last ten minutes (a PIN sign-in is
  // not such a session); the database judges that and the staff grant. The PIN is hashed out of the idempotency record.
  routes.put('/pin', async (c) => {
    const body = parseBody(await jsonObject(c), PinBody);
    if (pinTooSimple(body.pin)) throw new DomainError('PIN_TOO_SIMPLE');
    const accountId = c.get('actor').accountId;
    const res = await runIdempotent(
      c,
      'desktop.pin_set',
      body,
      async (tx) => {
        const salt = randomBytes(PIN_SALT_BYTES);
        const digest = pinDigest(pinPepperFrom(deps.env), accountId, salt, body.pin);
        await tx.execute(sql`select app.desktop_pin_set(${digest}::bytea, ${salt}::bytea)`);
        return { status: 200, data: {} };
      },
      { secretFields: ['pin'] },
    );
    // Success has no body. A rejection, or another status, goes through as the problem it is.
    return res.status === 200 ? c.body(null, 204) : res;
  });

  // Change the PIN with the current PIN (D391): any staff session, a PIN session included, and no code. The try is reserved
  // in `prepare`, which commits on its own and never runs on a replay, so a wrong current PIN counts once however often the
  // same Idempotency-Key is sent, and shares the one count (and the five-try lock) with the tile sign-in. A new PIN that is
  // too simple is refused before anything is counted. The PINs are hashed out of the idempotency record.
  routes.post('/pin/change', async (c) => {
    const body = parseBody(await jsonObject(c), PinChangeBody);
    if (pinTooSimple(body.pin)) throw new DomainError('PIN_TOO_SIMPLE');
    const actor = c.get('actor');
    const accountId = actor.accountId;

    // Each limit in a transaction of its own, so a refused request still counts against the address and the account.
    await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.pinIpTenMinutes, ipDigest(ipKey, clientIp(c))));
    await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.pinDevice, keyDigest(ipKey, `pin-change|${accountId}`)));

    const res = await runIdempotent<Record<string, never>, PinChangeAttempt>(
      c,
      'desktop.pin_change',
      body,
      async (tx, _op, attempt) => {
        // Constant-time comparison. The digest is 32 bytes on both sides.
        const pepper = pinPepperFrom(deps.env);
        const given = pinDigest(pepper, attempt.account_id, Buffer.from(attempt.salt), body.current_pin);
        const stored = Buffer.from(attempt.pin_digest);
        if (stored.length !== given.length || !timingSafeEqual(given, stored)) {
          throw new PinInvalidError(Number(attempt.attempts_left));
        }
        const salt = randomBytes(PIN_SALT_BYTES);
        const digest = pinDigest(pepper, attempt.account_id, salt, body.pin);
        await tx.execute(sql`select app.desktop_pin_change(${stored}::bytea, ${digest}::bytea, ${salt}::bytea)`);
        return { status: 200, data: {} };
      },
      {
        secretFields: ['current_pin', 'pin'],
        prepare: async (tx) => {
          const rows = await tx.execute<PinChangeAttempt>(
            sql`select account_id, pin_digest, salt, attempts_left from app.desktop_pin_change_attempt()`,
          );
          const row = rows[0];
          if (row === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
          return row;
        },
        // The fifth wrong try left the PIN locked: audit it once, in a transaction of its own so nothing can undo it. A failed
        // audit is logged and must not hide the answer the person was going to get.
        onReject: async (_tx, _err, prepared) => {
          if (prepared === undefined || Number(prepared.attempts_left) !== 0) return;
          try {
            await withActor(deps.db, actor, (own) => own.execute(sql`select app.desktop_pin_change_locked_audit()`));
          } catch {
            console.error(JSON.stringify({ level: 'error', event: 'pin_lockout_audit_failed' }));
          }
        },
      },
    );
    // Success has no body. A rejection, or another status, goes through as the problem it is.
    return res.status === 200 ? c.body(null, 204) : res;
  });

  // ---- without a session: the device token is the credential --------------------------------------------------

  routes.post('/quick-challenges', async (c) => {
    const body = parseBody(await jsonObject(c), DesktopQuickStartBody);
    const digest = deviceDigest(body.device_token);
    const id = randomUUID();
    const code = deps.newCode();
    const phone = await withPublicWrite(deps.db, async (tx) => {
      const device = await liveDevice(tx, digest);
      await refuseWhenAccessOff(tx, device.accountId);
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
      await refuseWhenAccessOff(tx, device.accountId);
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
      // One transaction: the code is spent, the device moves to its new token, the session is registered (assured: it
      // proved a fresh code) and a PIN lock is cleared. If any step fails, none of them happened.
      const done = await withPublicWrite(deps.db, async (tx) => {
        const rows = await tx.execute<{ expires_at: string }>(sql`
          select expires_at::text as expires_at
            from app.desktop_quick_complete(${challengeId}::uuid, ${digest}::bytea, ${deviceDigest(next)}::bytea,
                                            make_interval(secs => ${DESKTOP_DEVICE_TTL_SECONDS}))`);
        await tx.execute(sql`select app.session_register_for(${attempt.accountId}::uuid, ${session.session_id}::uuid, 'desktop_code')`);
        await tx.execute(sql`select app.desktop_pin_unlock(${challengeId}::uuid)`);
        return rows;
      });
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

  // PIN sign-in: the device token plus the four digits. Not recorded for idempotency (the answer carries tokens). The try
  // is reserved in a transaction of its own before the comparison, so a guess counts whatever happens next; five wrong
  // tries on an account lock the PIN, and only a code (quick, desk or WhatsApp sign-in) unlocks it.
  routes.post('/pin-sessions', async (c) => {
    const body = parseBody(await jsonObject(c), PinSessionBody);
    if (deps.sessionMinter === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
    const digest = deviceDigest(body.device_token);

    // Each limit in a transaction of its own, so a refused request still counts against the address.
    await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.pinIpTenMinutes, ipDigest(ipKey, clientIp(c))));
    await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.pinDevice, digest));

    // D499: a person switched off in every branch they work in is refused with the reason, before a try is counted. The PC's
    // device and PIN stay as they are and work again once access is back on.
    await withPublicWrite(deps.db, async (tx) => {
      const device = await liveDevice(tx, digest);
      await refuseWhenAccessOff(tx, device.accountId);
    });

    const attempt = await withPublicWrite(deps.db, async (tx) => {
      const rows = await tx.execute<{ account_id: string; pin_digest: Buffer; salt: Buffer; attempts_left: number }>(
        sql`select account_id, pin_digest, salt, attempts_left from app.desktop_pin_attempt(${digest}::bytea)`,
      );
      return rows[0];
    });
    if (attempt === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');

    // Constant-time comparison. The digest is 32 bytes on both sides.
    const given = pinDigest(pinPepperFrom(deps.env), attempt.account_id, Buffer.from(attempt.salt), body.pin);
    const stored = Buffer.from(attempt.pin_digest);
    // The lockout is audited here, not in the attempt: only once the PIN is known to stay locked (a wrong fifth try, or
    // a correct one whose completion failed), in a transaction of its own so nothing that follows can undo it. A failed
    // audit is logged and must not hide the answer the person was going to get.
    const auditLockout = async () => {
      if (Number(attempt.attempts_left) !== 0) return;
      try {
        await withPublicWrite(deps.db, (tx) => tx.execute(sql`select app.desktop_pin_locked_audit(${digest}::bytea)`));
      } catch {
        console.error(JSON.stringify({ level: 'error', event: 'pin_lockout_audit_failed' }));
      }
    };
    if (stored.length !== given.length || !timingSafeEqual(given, stored)) {
      await auditLockout();
      throw new PinInvalidError(Number(attempt.attempts_left));
    }

    // The session is minted outside any transaction; completing registers it and rotates the device token in one.
    const next = newDeviceToken();
    const device = { expiresAt: '' };
    let minted;
    try {
      minted = await mintAndRegister(deps, attempt.account_id, async (tx, sessionId) => {
        const rows = await tx.execute<{ expires_at: string }>(sql`
          select expires_at::text as expires_at
            from app.desktop_pin_complete(${digest}::bytea, ${deviceDigest(next)}::bytea, ${sessionId}::uuid,
                                          make_interval(secs => ${DESKTOP_DEVICE_TTL_SECONDS}))`);
        const expires = rows[0]?.expires_at;
        if (expires === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
        device.expiresAt = new Date(expires).toISOString();
      });
    } catch (err) {
      // The completion rolled back, so a fifth try leaves the PIN locked: record it, then fail as before.
      await auditLockout();
      throw err;
    }
    return ok(c, {
      access_token: minted.access_token,
      refresh_token: minted.refresh_token,
      expires_at: minted.expires_at,
      device_token: next,
      device_expires_at: device.expiresAt,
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
