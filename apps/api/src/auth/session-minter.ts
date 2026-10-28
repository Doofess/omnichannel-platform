import { DomainError } from '@omni/booking-domain';
import { createClient } from '@supabase/supabase-js';

export interface MintedSession {
  access_token: string;
  refresh_token: string;
  /** Unix seconds. */
  expires_at: number;
}

/** Makes a Supabase Auth session for an account without a password (desktop quick sign-in, D251). */
export interface SessionMinter {
  mint(accountId: string): Promise<MintedSession>;
  /** Ends the session of this access token (and only that session: local scope). Called when a minted session is never handed out. */
  revoke(accessToken: string): Promise<void>;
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
        return { access_token: session.access_token, refresh_token: session.refresh_token, expires_at: session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in };
      } catch (err) {
        console.error(JSON.stringify({ level: 'error', event: 'session_mint_failed' }));
        throw err instanceof DomainError ? err : new DomainError('TEMPORARILY_UNAVAILABLE');
      }
    },
    async revoke(accessToken) {
      // Local scope: only the session minted for this sign-in, never the account's other sessions (the phone app).
      const { error } = await admin.auth.admin.signOut(accessToken, 'local');
      if (error !== null) throw new Error('session revoke failed');
    },
  };
}
