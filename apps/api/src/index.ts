import { randomBytes } from 'node:crypto';
import { createRemoteJWKSet } from 'jose';
import { createApp } from './app.js';
import { createJwtVerifier } from './auth/jwt.js';
import { supabaseSessionMinter } from './auth/session-minter.js';
import { createDb } from './db/client.js';
import { parseEnv, type Env } from './env.js';
import { disabledObjectStore, memoryObjectStore, supabaseObjectStore, type ObjectStore } from './media/store.js';
import { DevCodeSender, DisabledCodeSender, type CodeSender } from './verification/code-sender.js';
import { countStatement } from './obs/timing.js';
import { newCode } from './verification/codes.js';
import { ISSUE_SEND_DEADLINE_MS } from './verification/limits.js';
import { WhatsAppCodeSender } from './verification/whatsapp-sender.js';

const env = parseEnv(process.env);

// The API generates and checks every code (D200); the sender only delivers it. `fake` exists for tests only and is
// refused here, so a misconfigured deployment fails at start instead of accepting any code.
function codeSender(e: Env): CodeSender {
  switch (e.VERIFY_MODE) {
    case 'whatsapp':
      // parseEnv guarantees the three WhatsApp values for this mode. The send waits no longer than the issue route does.
      return new WhatsAppCodeSender({
        accessToken: e.WHATSAPP_ACCESS_TOKEN ?? '',
        phoneNumberId: e.WHATSAPP_PHONE_NUMBER_ID ?? '',
        templateName: e.WHATSAPP_TEMPLATE_NAME ?? '',
        graphVersion: e.WHATSAPP_GRAPH_VERSION,
        timeoutMs: ISSUE_SEND_DEADLINE_MS,
      });
    case 'dev':
      return new DevCodeSender();
    case 'disabled':
      return new DisabledCodeSender();
    case 'fake':
      throw new Error('VERIFY_MODE=fake is for tests only');
  }
}

// parseEnv guarantees the secret key for supabase and refuses memory on Vercel.
function objectStore(e: Env): ObjectStore {
  switch (e.STORAGE_MODE) {
    case 'supabase':
      return supabaseObjectStore({ url: e.SUPABASE_URL, secretKey: e.STORAGE_SECRET_KEY ?? '', bucket: 'media', timeoutMs: 10_000 });
    case 'memory':
      return memoryObjectStore();
    case 'disabled':
      console.warn('media storage disabled: STORAGE_MODE unset or disabled');
      return disabledObjectStore();
  }
}

// parseEnv guarantees the key for whatsapp and dev; disabled gets a random one, which no stored digest can match.
const codeKey = env.VERIFY_CODE_KEY !== undefined ? Buffer.from(env.VERIFY_CODE_KEY, 'base64') : randomBytes(32);

// Vercel entry.
export default createApp({
  env,
  db: createDb(env.API_DATABASE_URL, env.API_TIMING === '1' ? { onQuery: countStatement } : {}),
  verifyJwt: createJwtVerifier({
    issuer: env.SUPABASE_JWT_ISSUER,
    audience: 'authenticated',
    jwks: createRemoteJWKSet(new URL(`${env.SUPABASE_JWT_ISSUER}/.well-known/jwks.json`)),
  }),
  codeSender: codeSender(env),
  codeKey,
  store: objectStore(env),
  // parseEnv guarantees the key unless VERIFY_MODE=disabled, where no code can be sent and quick sign-in stays off.
  ...(env.SUPABASE_SECRET_KEY !== undefined && env.SUPABASE_SECRET_KEY !== '' && {
    sessionMinter: supabaseSessionMinter({ url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY }),
  }),
  // dev uses a fixed code, so a developer needs no channel
  newCode: env.VERIFY_MODE === 'dev' ? () => '123456' : newCode,
});
