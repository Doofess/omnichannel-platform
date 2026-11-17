import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { withAccount, type Db } from '../db/client.js';
import type { VerifiedToken } from './jwt.js';

export interface SessionInfo {
  accountId: string;
  sessionId: string;
  accessState: 'enabled' | 'recovery_locked';
  /** The account's saved language; the viewer language of every read (L16). */
  language: 'he' | 'en';
}

interface SessionRow extends Record<string, unknown> {
  state: string;
  session_epoch: string;
  account_epoch: string;
  unexpired: boolean;
  access_state: string;
  language: string;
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

    // Registration runs inside app.register_session: the API role cannot insert session or account rows itself,
    // so every security column takes its canonical value there. The function registers a session only if it is
    // new to a live, enabled account AND was created after the account's last epoch bump (a session from before
    // a bump or recovery lock that the API never saw would otherwise take the post-bump epoch and become valid).
    // Already registered sessions keep their row and are judged by the epoch comparison below.
    await tx.execute(sql`select app.register_session(${sessionId}::uuid)`);

    const rows = await tx.execute<SessionRow>(sql`
      select s.state, s.security_epoch::text as session_epoch, a.security_epoch::text as account_epoch,
             s.expires_at > now() as unexpired, a.access_state, a.preferred_language as language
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
    // A session that passed the fence slides back to 90 days once it was last seen over a day ago (a no-op otherwise).
    await tx.execute(sql`select app.session_touch(${sessionId}::uuid)`);
    return { accountId, sessionId, accessState: row.access_state, language: row.language === 'en' ? 'en' : 'he' };
  });
}
