import { createRemoteJWKSet } from 'jose';
import { createApp } from './app.js';
import { createJwtVerifier } from './auth/jwt.js';
import { createDb } from './db/client.js';
import { parseEnv, type Env } from './env.js';
import { DisabledVerifyClient, GoTrueVerifyClient, type SupabaseVerifyClient } from './sms/verify-client.js';

const env = parseEnv(process.env);

// The SMS provider is Supabase Auth (Twilio Verify). `fake` exists for tests only and is refused here, so a
// misconfigured deployment fails at start instead of accepting any code.
function verifyClient(e: Env): SupabaseVerifyClient {
  switch (e.VERIFY_MODE) {
    case 'supabase':
      return new GoTrueVerifyClient({ supabaseUrl: e.SUPABASE_URL, publishableKey: e.SUPABASE_PUBLISHABLE_KEY });
    case 'disabled':
      return new DisabledVerifyClient();
    case 'fake':
      throw new Error('VERIFY_MODE=fake is for tests only');
  }
}

// Vercel entry.
export default createApp({
  env,
  db: createDb(env.API_DATABASE_URL),
  verifyJwt: createJwtVerifier({
    issuer: env.SUPABASE_JWT_ISSUER,
    audience: 'authenticated',
    jwks: createRemoteJWKSet(new URL(`${env.SUPABASE_JWT_ISSUER}/.well-known/jwks.json`)),
  }),
  verify: verifyClient(env),
});
