import type { SessionTokens } from '@omni/api-contract';
import { supabase } from '../session/supabase';

/**
 * Makes the app's Supabase session the one a verification just bound its proof to. The first answer carries the new
 * tokens; an idempotent replay does not, and the current session is refreshed instead. Throws on failure. Tokens are
 * never logged.
 */
export async function adoptSession(tokens: Pick<SessionTokens, 'access_token' | 'refresh_token'> | undefined) {
  const { error } = tokens
    ? await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token })
    : await supabase.auth.refreshSession();
  if (error) throw error;
}
