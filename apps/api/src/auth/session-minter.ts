import { DomainError } from '@omni/booking-domain';
import { createClient } from '@supabase/supabase-js';
import { decodeJwt } from 'jose';

export interface MintedSession {
  access_token: string;
  refresh_token: string;
  /** Unix seconds. */
  expires_at: number;
  /** The Auth session id (the `session_id` claim of the access token), which `session_access` is keyed by. */
  session_id: string;
}

/** Makes a Supabase Auth session for an account without a password (desktop quick sign-in, D251, phone sign-in). */
export interface SessionMinter {
  mint(accountId: string): Promise<MintedSession>;
  /** Makes the Auth user of a new account: the API's own id, the synthetic email, nothing else. TEMPORARILY_UNAVAILABLE on failure. */
  createUser(accountId: string): Promise<void>;
  /** Removes an Auth user that never got an account. TEMPORARILY_UNAVAILABLE on failure. */
  deleteUser(accountId: string): Promise<void>;
  /** Ends the session of this access token (and only that session: local scope). Called when a minted session is never handed out. */
  revoke(accessToken: string): Promise<void>;
}

/** The synthetic Auth email of an account (option A): the minter finds the user by it and nobody can receive mail there. */
export function accountEmail(id: string): string {
  return `${id}@accounts.invalid`;
}

const OPTIONS = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } } as const;

/**
 * The minter on Supabase Auth: the admin API looks the user up and generates a magic-link token (no email is sent),
 * and a second, separate client verifies that token hash, which yields a real session. Nothing here is logged or
 * returned in an error: any failure is TEMPORARILY_UNAVAILABLE and the caller retries.
 */
export function supabaseSessionMinter(input: { url: string; secretKey: string }): SessionMinter {
  const admin = createClient(input.url, input.secretKey, OPTIONS);
  return {
    async mint(accountId) {
      try {
        const found = await admin.auth.admin.getUserById(accountId);
        const email = found.data.user?.email;
        if (found.error !== null || email === undefined || email === '') throw new DomainError('TEMPORARILY_UNAVAILABLE');

        const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
        const hashed = link.data.properties?.hashed_token;
        if (link.error !== null || hashed === undefined || hashed === '') throw new DomainError('TEMPORARILY_UNAVAILABLE');

        // The verify call must not run as the admin client: it would store the session on it. A client of its own,
        // with the same key (the verify route needs no user token), keeps the admin client stateless.
        const verifier = createClient(input.url, input.secretKey, OPTIONS);
        const verified = await verifier.auth.verifyOtp({ token_hash: hashed, type: 'email' });
        const session = verified.data.session;
        if (verified.error !== null || session === null || session.user.id !== accountId) {
          throw new DomainError('TEMPORARILY_UNAVAILABLE');
        }
        // The access token was just issued by the Auth server over this connection, so its claims are read, not verified.
        const sessionId = decodeJwt(session.access_token)['session_id'];
        if (typeof sessionId !== 'string' || sessionId === '') throw new DomainError('TEMPORARILY_UNAVAILABLE');
        return {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_at: session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in,
          session_id: sessionId,
        };
      } catch (err) {
        console.error(JSON.stringify({ level: 'error', event: 'session_mint_failed' }));
        throw err instanceof DomainError ? err : new DomainError('TEMPORARILY_UNAVAILABLE');
      }
    },
    async createUser(accountId) {
      try {
        const { error } = await admin.auth.admin.createUser({ id: accountId, email: accountEmail(accountId), email_confirm: true });
        if (error !== null) throw new Error('create failed');
      } catch {
        console.error(JSON.stringify({ level: 'error', event: 'account_create_failed' }));
        throw new DomainError('TEMPORARILY_UNAVAILABLE');
      }
    },
    async deleteUser(accountId) {
      try {
        const { error } = await admin.auth.admin.deleteUser(accountId);
        if (error !== null) throw new Error('delete failed');
      } catch {
        console.error(JSON.stringify({ level: 'error', event: 'account_delete_failed' }));
        throw new DomainError('TEMPORARILY_UNAVAILABLE');
      }
    },
    async revoke(accessToken) {
      // Local scope: only the session minted for this sign-in, never the account's other sessions (the phone app).
      const { error } = await admin.auth.admin.signOut(accessToken, 'local');
      if (error !== null) throw new Error('session revoke failed');
    },
  };
}
