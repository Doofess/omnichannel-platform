import { randomUUID } from 'node:crypto';
import { DomainError } from '@omni/booking-domain';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type CryptoKey, type JWK } from 'jose';
import { createApp, type AppDeps, type SupabaseVerifyClient } from '../../src/app.js';
import { createDb } from '../../src/db/client.js';
import type { Env } from '../../src/env.js';
import { seedAccount, seedAuthSession } from '../../../../tests/integration/db/support/fixtures.js';

export const API_DATABASE_URL =
  'postgresql://app_api_authenticator:local-only-app-api@127.0.0.1:54322/postgres';

const SUPABASE_URL = 'http://127.0.0.1:54321';
const KID = 'test-es256';

// Placeholder claim shape; Task 5 moves the real SupabaseClaims next to the verifier.
export interface SupabaseClaims {
  sub: string;
  session_id: string;
  iss: string;
  aud: string;
  role: string;
  exp: number;
  iat: number;
}

const { publicKey, privateKey } = await generateKeyPair('ES256');
const publicJwk: JWK = { ...(await exportJWK(publicKey)), kid: KID, alg: 'ES256', use: 'sig' };

/** Local JWKS holding the harness public key (Task 5 verifies against it). */
export const localJwks = createLocalJWKSet({ keys: [publicJwk] });

export async function signToken(
  claims: Partial<SupabaseClaims> = {},
  opts: { alg?: string; key?: CryptoKey | Uint8Array } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const full: SupabaseClaims = {
    sub: randomUUID(),
    session_id: randomUUID(),
    iss: `${SUPABASE_URL}/auth/v1`,
    aud: 'authenticated',
    role: 'authenticated',
    iat: now,
    exp: now + 3600,
    ...claims,
  };
  return new SignJWT({ ...full })
    .setProtectedHeader({ alg: opts.alg ?? 'ES256', kid: KID })
    .sign(opts.key ?? privateKey);
}

/** A real account and Supabase Auth session, with a token whose `sub` and `session_id` are those ids. */
export async function newUser(): Promise<{ userId: string; sessionId: string; token: string }> {
  const userId = await seedAccount();
  const sessionId = await seedAuthSession(userId);
  const token = await signToken({ sub: userId, session_id: sessionId });
  return { userId, sessionId, token };
}

const testEnv: Env = {
  API_DATABASE_URL,
  SUPABASE_URL,
  SUPABASE_JWT_ISSUER: `${SUPABASE_URL}/auth/v1`,
  SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
  REQUEST_DIGEST_KEY: 'k'.repeat(32),
  VERIFY_MODE: 'fake',
  APPLE_ENABLED: false,
};

// Task 5 replaces the verifier and Task 7 the SMS client; until then the ports are placeholders.
export function testApp(overrides: Partial<AppDeps> = {}) {
  const verify: SupabaseVerifyClient = {};
  const deps: AppDeps = {
    env: testEnv,
    db: createDb(API_DATABASE_URL),
    verifyJwt: async () => {
      throw new DomainError('UNAUTHENTICATED');
    },
    verify,
    ...overrides,
  };
  return { app: createApp(deps), db: deps.db, verify, signToken };
}
