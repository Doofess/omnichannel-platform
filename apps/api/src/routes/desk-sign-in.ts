import { createHash, randomBytes } from 'node:crypto';
import { DeskSignInBody, PHONE_E164, PickupBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { findOrCreateAccount, mintAndRegister, toSessionTokens } from '../auth/sign-in-flow.js';
import { withPublic, withPublicWrite } from '../db/client.js';
import { issueDeviceInTx, newDeviceToken } from '../desktop/devices.js';
import { jsonObject, parseBody, stringField } from '../http/body.js';
import { clientIp, ipDigest, ipKeyFrom, keyDigest } from '../http/client-ip.js';
import { mapPgError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { deskReferenceDigest, deskReferenceKeyFrom, newDeskReference } from '../verification/desk-reference.js';
import { ISSUE_RESPONSE_FLOOR_MS } from '../verification/limits.js';
import { limitsFor, takePublicLimit } from '../verification/public-limits.js';
import { atLeast } from '../verification/send.js';

// Desk sign-in. A person with no session asks a branch desk for one, a receptionist or manager approves on the staff
// routes (desk-verification.ts), and the person's device polls for the session. The pickup token is the person's secret:
// the server keeps only its SHA-256, so a database read cannot sign anyone in. Nothing here reads a session; the limits
// stand in for the account. Every decision is made in the app.desk_sign_in_* functions.

const digestOf = (pickupToken: string): Buffer => createHash('sha256').update(pickupToken).digest();

const codeOf = (err: unknown): string => (err instanceof DomainError ? err : mapPgError(err)).code;

export function deskSignInRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const limits = limitsFor(deps);
  const ipKey = ipKeyFrom(deps.env);
  const referenceKey = deskReferenceKeyFrom(deps.env);

  routes.post('/', async (c) => {
    const raw = await jsonObject(c);
    // By hand first: a malformed number is PHONE_INVALID, judged before the response floor starts.
    const phone = stringField(raw, 'phone_e164');
    if (!PHONE_E164.test(phone)) throw new DomainError('PHONE_INVALID');
    const body = parseBody(raw, DeskSignInBody);

    const floor = deps.codeIssueFloorMs ?? ISSUE_RESPONSE_FLOOR_MS;
    const started = performance.now();
    return atLeast(started, floor, async () => {
      const token = randomBytes(32).toString('base64url');
      const digest = digestOf(token);
      // Each limit is taken in a transaction of its own, so a refused open still counts against the address. The number's
      // quota is keyed by the number and the address: a stranger cannot use up a number's quota for everyone.
      const ip = ipDigest(ipKey, clientIp(c));
      await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.deskIpHour, ip));
      await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.deskPhoneHour, keyDigest(ipKey, `${phone}|${ip.toString('hex')}`)));
      // The reference is made here and goes only to the person; the database gets its keyed digest and nothing else.
      const reference = newDeskReference();
      const referenceDigest = deskReferenceDigest(referenceKey, reference);
      const opened = await withPublicWrite(deps.db, async (tx) => {
        try {
          const rows = await tx.execute<{ expires_at: string }>(sql`
            select expires_at::text as expires_at
              from app.desk_sign_in_open(${body.branch_id}::uuid, ${phone}, ${body.install_id.toLowerCase()}::uuid,
                                         ${body.client}, ${digest}::bytea, ${referenceDigest}::bytea)`);
          const row = rows[0];
          if (row === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
          return row;
        } catch (err) {
          throw err instanceof DomainError ? err : mapPgError(err);
        }
      });
      return ok(
        c,
        { reference, pickup_token: token, expires_at: new Date(opened.expires_at).toISOString() },
        { status: 201 },
      );
    });
  });

  routes.post('/status', async (c) => {
    const body = parseBody(await jsonObject(c), PickupBody);
    const digest = digestOf(body.pickup_token);

    // The poll limit is taken in a transaction of its own, so the status read below never holds a connection for it.
    await withPublicWrite(deps.db, (tx) => takePublicLimit(tx, limits.deskPollToken, digest));

    const readState = async () => {
      const rows = await withPublic(deps.db, (tx) =>
        tx.execute<{ state: string; phone_e164: string | null; client: string | null }>(sql`
          select state, phone_e164, client from app.desk_sign_in_status(${digest}::bytea)`),
      );
      const row = rows[0];
      if (row === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
      return row;
    };
    const current = await readState();
    if (current.state !== 'approved' || current.phone_e164 === null) return ok(c, { state: current.state });
    const phone = current.phone_e164;
    if (deps.sessionMinter === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');

    // Another poll (or the clock) closed the request while this one worked: say what it reads now. A request that still
    // reads approved was claimed in between.
    const closed = async () => {
      const now = await readState();
      return ok(c, { state: now.state === 'approved' ? 'claimed' : now.state });
    };

    let accountId: string;
    try {
      accountId = await findOrCreateAccount(deps, phone, async (tx, newAccount) => {
        const rows = await tx.execute<{ account_id: string }>(
          sql`select account_id from app.desk_sign_in_bind(${digest}::bytea, ${newAccount}::uuid)`,
        );
        const account = rows[0]?.account_id;
        if (account === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
        return account;
      });
    } catch (err) {
      if (codeOf(err) === 'DESK_REQUEST_CLOSED') return closed();
      throw err;
    }

    // A Windows claim also remembers the PC, for the install that opened the request, in the same transaction.
    const device = current.client === 'windows' ? { token: newDeviceToken(), expiresAt: '' } : null;
    let minted;
    try {
      minted = await mintAndRegister(deps, accountId, async (tx, sessionId) => {
        await tx.execute(sql`select app.desk_sign_in_complete(${digest}::bytea, ${accountId}::uuid, ${sessionId}::uuid)`);
        if (device !== null) {
          const rows = await tx.execute<{ install_id: string | null }>(
            sql`select app.desk_sign_in_install(${digest}::bytea) as install_id`,
          );
          const install = rows[0]?.install_id;
          if (install == null) throw new DomainError('DESK_REQUEST_CLOSED');
          device.expiresAt = await issueDeviceInTx(tx, accountId, sessionId, install, device.token);
        }
      });
    } catch (err) {
      // mintAndRegister has revoked the session it just minted before the error comes out.
      if (codeOf(err) === 'DESK_REQUEST_CLOSED') return closed();
      throw err;
    }
    const out: Record<string, unknown> = {
      state: 'approved',
      session: toSessionTokens(minted, (deps.now?.() ?? new Date()).getTime()),
      account_id: accountId,
    };
    if (device !== null) out['device'] = { device_token: device.token, expires_at: device.expiresAt };
    return ok(c, out);
  });

  routes.post('/withdraw', async (c) => {
    const body = parseBody(await jsonObject(c), PickupBody);
    const digest = digestOf(body.pickup_token);
    await withPublicWrite(deps.db, async (tx) => {
      try {
        await tx.execute(sql`select app.desk_sign_in_withdraw(${digest}::bytea)`);
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    });
    return ok(c, { state: 'withdrawn' });
  });

  return routes;
}
