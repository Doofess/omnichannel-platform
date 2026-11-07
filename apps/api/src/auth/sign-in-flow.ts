import { randomUUID } from 'node:crypto';
import type { SessionTokens } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { AppDeps } from '../app.js';
import { withPublic, withPublicWrite, type Tx } from '../db/client.js';
import { mapPgError } from '../http/problem.js';
import type { MintedSession, SessionMinter } from './session-minter.js';

// The steps that phone sign-in and desk sign-in share after the person has proved the phone: find or make the account,
// then mint a session and register it. Every decision is made in SQL under the per-phone lock; the Auth server is only
// called around it, so a failure on either side leaves something the sweep or a retry puts right.

function requireMinter(deps: Pick<AppDeps, 'sessionMinter'>): SessionMinter {
  if (deps.sessionMinter === undefined) throw new DomainError('TEMPORARILY_UNAVAILABLE');
  return deps.sessionMinter;
}

/** Deletes an Auth user that got no account. A failure is logged and left to the worker sweep. */
async function deleteQuietly(minter: SessionMinter, accountId: string): Promise<void> {
  try {
    await minter.deleteUser(accountId);
  } catch {
    console.error(JSON.stringify({ level: 'error', event: 'sign_in_orphan_delete_failed' }));
  }
}

/**
 * The account that holds `phone`, made if there is none. The lookup runs first; with no account the Auth user is made
 * (the API's own id) and `bind` creates the account under the phone lock, or returns the account another sign-in
 * created meanwhile. An Auth user that did not become the account is deleted. `bind` may refuse (a disabled,
 * recovery-locked or dormant account): nothing is left behind.
 */
export async function findOrCreateAccount(
  deps: AppDeps,
  phone: string,
  bind: (tx: Tx, newAccount: string | null) => Promise<string>,
): Promise<string> {
  const minter = requireMinter(deps);
  for (let round = 0; ; round += 1) {
    const found = await withPublic(deps.db, (tx) =>
      tx.execute<{ account_id: string }>(sql`select account_id from app.sign_in_lookup(${phone})`),
    );
    const newId = found.length === 0 ? randomUUID() : null;
    if (newId !== null) await minter.createUser(newId);

    let account: string;
    try {
      account = await withPublicWrite(deps.db, (tx) => bind(tx, newId));
    } catch (err) {
      if (newId !== null) await deleteQuietly(minter, newId);
      // The account the lookup saw is gone (removed in between): look again, once, and make one.
      if (newId === null && round === 0 && (err instanceof DomainError ? err : mapPgError(err)).code === 'NOT_FOUND') continue;
      throw err;
    }
    if (newId !== null && account !== newId) await deleteQuietly(minter, newId);
    return account;
  }
}

/**
 * Mints a session for the account and registers it in `register` (one transaction). If the registration fails, the
 * minted session is revoked (best effort) before the error goes on, so no unregistered session outlives the request.
 */
export async function mintAndRegister(
  deps: AppDeps,
  accountId: string,
  register: (tx: Tx, sessionId: string) => Promise<void>,
): Promise<MintedSession> {
  const minter = requireMinter(deps);
  const minted = await minter.mint(accountId);
  try {
    await withPublicWrite(deps.db, (tx) => register(tx, minted.session_id));
  } catch (err) {
    try {
      await minter.revoke(minted.access_token);
    } catch {
      console.error(JSON.stringify({ level: 'error', event: 'session_revoke_failed' }));
    }
    throw err;
  }
  return minted;
}

/** The tokens a client stores: expires_in counts from `nowMs`. */
export function toSessionTokens(m: MintedSession, nowMs: number): SessionTokens {
  return {
    access_token: m.access_token,
    refresh_token: m.refresh_token,
    expires_in: Math.max(0, m.expires_at - Math.floor(nowMs / 1000)),
  };
}
