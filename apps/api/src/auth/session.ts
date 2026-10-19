import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { withAccount, type Db } from '../db/client.js';
import type { VerifiedToken } from './jwt.js';

export interface SessionInfo {
  accountId: string;
  sessionId: string;
  accessState: 'enabled' | 'recovery_locked';
  staffAssurance: 'none' | 'sms' | 'passkey';
}

interface SessionRow extends Record<string, unknown> {
  state: string;
  session_epoch: string;
  account_epoch: string;
  unexpired: boolean;
  staff_assurance: SessionInfo['staffAssurance'];
  access_state: string;
}

/**
 * Registers the account and session on first sight, then applies the session fence. The Supabase Auth
 * session is checked first (through `app.auth_session_is_live`, which also pins it to the token user),
 * so a deleted, expired or foreign session never creates rows. `SESSION_REVOKED` covers a revoked or
 * expired `session_access` row, an epoch mismatch, a dead Auth session, a disabled account, a first-seen session
 * created before the account's last epoch bump, and a first-seen session on a recovery-locked account.
 */
export async function resolveSession(db: Db, token: VerifiedToken): Promise<SessionInfo> {
  const accountId = token.sub;
  const sessionId = token.sessionId;
  return withAccount(db, accountId, async (tx) => {
    const live = await tx.execute<{ live: boolean | null }>(
      sql`select app.auth_session_is_live(${sessionId}::uuid, ${accountId}::uuid) as live`,
    );
    if (live[0]?.live !== true) throw new DomainError('SESSION_REVOKED');

    await tx.execute(
      sql`insert into app.app_accounts (id) values (${accountId}::uuid) on conflict (id) do nothing`,
    );
    // Register a session only if it is new to a live account AND was created after the account's last epoch
    // bump. A session created before a bump or recovery lock that the API never saw would otherwise take the
    // post-bump epoch and become valid. Already registered sessions keep their row (on conflict do nothing)
    // and are judged by the epoch comparison below. signed_in_at is the Auth session's creation time; the
    // token iat moves with every refresh and cannot date the sign-in.
    await tx.execute(sql`
      insert into app.session_access
        (id, account_id, security_epoch, signed_in_at, phone_proof_revision, expires_at)
      select ${sessionId}::uuid, a.id, a.security_epoch, s.created_at,
             a.phone_proof_revision, now() + interval '30 days'
      from app.app_accounts a
      cross join (select app.auth_session_created_at(${sessionId}::uuid, ${accountId}::uuid) as created_at) s
      where a.id = ${accountId}::uuid
        and a.access_state = 'enabled'
        and s.created_at >= a.security_epoch_changed_at
      on conflict (id) do nothing`);

    const rows = await tx.execute<SessionRow>(sql`
      select s.state, s.security_epoch::text as session_epoch, a.security_epoch::text as account_epoch,
             s.expires_at > now() as unexpired, s.staff_assurance, a.access_state
      from app.session_access s
      join app.app_accounts a on a.id = s.account_id
      where s.id = ${sessionId}::uuid and s.account_id = ${accountId}::uuid`);
    const row = rows[0];
    if (
      row === undefined ||
      row.state !== 'valid' ||
      row.session_epoch !== row.account_epoch ||
      !row.unexpired ||
      (row.access_state !== 'enabled' && row.access_state !== 'recovery_locked')
    ) {
      throw new DomainError('SESSION_REVOKED');
    }
    return { accountId, sessionId, accessState: row.access_state, staffAssurance: row.staff_assurance };
  });
}
