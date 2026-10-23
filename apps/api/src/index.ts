import { createRemoteJWKSet } from 'jose';
import { createApp } from './app.js';
import { createJwtVerifier } from './auth/jwt.js';
import { createDb } from './db/client.js';
import { parseEnv, type Env } from './env.js';
import { DevVerifyClient, DisabledVerifyClient, TwilioVerifyClient, type SmsVerifyClient } from './sms/verify-client.js';

const env = parseEnv(process.env);

// The SMS provider is Twilio Verify, called by the API itself (D197). `fake` exists for tests only and is refused here, so a
// misconfigured deployment fails at start instead of accepting any code.
function verifyClient(e: Env): SmsVerifyClient {
  switch (e.VERIFY_MODE) {
    case 'twilio':
      // parseEnv guarantees the three variables for this mode.
      return new TwilioVerifyClient({
        accountSid: e.TWILIO_ACCOUNT_SID!,
        authToken: e.TWILIO_AUTH_TOKEN!,
        serviceSid: e.TWILIO_VERIFY_SERVICE_SID!,
      });
    case 'dev':
      return new DevVerifyClient();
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
