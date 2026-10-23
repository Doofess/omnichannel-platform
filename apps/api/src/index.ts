import { randomBytes } from 'node:crypto';
import { createRemoteJWKSet } from 'jose';
import { createApp } from './app.js';
import { createJwtVerifier } from './auth/jwt.js';
import { createDb } from './db/client.js';
import { parseEnv, type Env } from './env.js';
import { DevCodeSender, DisabledCodeSender, type CodeSender } from './sms/code-sender.js';
import { newCode } from './sms/codes.js';

const env = parseEnv(process.env);

// The API generates and checks every code (D200); the sender only delivers it. `fake` exists for tests only and is
// refused here, so a misconfigured deployment fails at start instead of accepting any code. `whatsapp` has no sender
// yet (plan 12, Task 3), so it fails at start too rather than running with codes nobody receives.
function codeSender(e: Env): CodeSender {
  switch (e.VERIFY_MODE) {
    case 'whatsapp':
      throw new Error('VERIFY_MODE=whatsapp: the WhatsApp sender is not installed yet');
    case 'dev':
      return new DevCodeSender();
    case 'disabled':
      return new DisabledCodeSender();
    case 'fake':
      throw new Error('VERIFY_MODE=fake is for tests only');
  }
}

// parseEnv guarantees the key for whatsapp and dev; disabled gets a random one, which no stored digest can match.
const codeKey = env.VERIFY_CODE_KEY !== undefined ? Buffer.from(env.VERIFY_CODE_KEY, 'base64') : randomBytes(32);

// Vercel entry.
export default createApp({
  env,
  db: createDb(env.API_DATABASE_URL),
  verifyJwt: createJwtVerifier({
    issuer: env.SUPABASE_JWT_ISSUER,
    audience: 'authenticated',
    jwks: createRemoteJWKSet(new URL(`${env.SUPABASE_JWT_ISSUER}/.well-known/jwks.json`)),
  }),
  codeSender: codeSender(env),
  codeKey,
  // dev uses a fixed code, so a developer needs no channel
  newCode: env.VERIFY_MODE === 'dev' ? () => '123456' : newCode,
});
