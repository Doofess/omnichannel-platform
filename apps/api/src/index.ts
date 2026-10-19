import { createRemoteJWKSet } from 'jose';
import { createApp } from './app.js';
import { createJwtVerifier } from './auth/jwt.js';
import { createDb } from './db/client.js';
import { parseEnv } from './env.js';

const env = parseEnv(process.env);

// Vercel entry. Task 7 replaces the placeholder SMS client with the real one.
export default createApp({
  env,
  db: createDb(env.API_DATABASE_URL),
  verifyJwt: createJwtVerifier({
    issuer: env.SUPABASE_JWT_ISSUER,
    audience: 'authenticated',
    jwks: createRemoteJWKSet(new URL(`${env.SUPABASE_JWT_ISSUER}/.well-known/jwks.json`)),
  }),
  verify: {},
});
