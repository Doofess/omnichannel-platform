import { randomBytes, randomUUID } from 'node:crypto';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type CryptoKey, type JWK } from 'jose';
import { createApp, type AppDeps } from '../../src/app.js';
import { createJwtVerifier, type SupabaseClaims } from '../../src/auth/jwt.js';
import { createDb } from '../../src/db/client.js';
import type { Env } from '../../src/env.js';
import { ok } from '../../src/http/respond.js';
import { memoryObjectStore } from '../../src/media/store.js';
import { FakeCodeSender, type CodeSender } from '../../src/verification/code-sender.js';
import { PUBLIC_LIMITS, type PublicLimit, type PublicLimitName } from '../../src/verification/public-limits.js';
import { owner } from '../../../../tests/integration/db/support/db.js';
import {
  seedAccount,
  seedAuthSession,
  type Actor,
} from '../../../../tests/integration/db/support/fixtures.js';

export type { SupabaseClaims } from '../../src/auth/jwt.js';

export const API_DATABASE_URL =
  'postgresql://app_api_authenticator:local-only-app-api@127.0.0.1:54322/postgres';

export const SUPABASE_URL = 'http://127.0.0.1:54321';
export const ISSUER = `${SUPABASE_URL}/auth/v1`;
export const KID = 'test-es256';

const { publicKey, privateKey } = await generateKeyPair('ES256');
export const publicJwk: JWK = { ...(await exportJWK(publicKey)), kid: KID, alg: 'ES256', use: 'sig' };

/** Local JWKS holding the harness public key. */
export const localJwks = createLocalJWKSet({ keys: [publicJwk] });

/** A claim set where a key set to `undefined` is left out of the token. */
export type ClaimOverrides = { [K in keyof SupabaseClaims]?: SupabaseClaims[K] | undefined };

export async function signToken(
  claims: ClaimOverrides = {},
  opts: { alg?: string; key?: CryptoKey | Uint8Array; kid?: string } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const full: Record<string, unknown> = {
    sub: randomUUID(),
    session_id: randomUUID(),
    iss: ISSUER,
    aud: 'authenticated',
    role: 'authenticated',
    iat: now,
    exp: now + 3600,
    ...claims,
  };
  return new SignJWT(full)
    .setProtectedHeader({ alg: opts.alg ?? 'ES256', kid: opts.kid ?? KID })
    .sign(opts.key ?? privateKey);
}

/** A real account and Supabase Auth session, with a token whose `sub` and `session_id` are those ids. */
export async function newUser(): Promise<{ userId: string; sessionId: string; token: string }> {
  const userId = await seedAccount();
  const sessionId = await seedAuthSession(userId);
  const token = await signToken({ sub: userId, session_id: sessionId });
  return { userId, sessionId, token };
}

/** A Supabase Auth user and session the API has never seen: no app_accounts or session_access row yet. */
export async function newUnregisteredUser(): Promise<{ userId: string; sessionId: string; token: string }> {
  const userId = randomUUID();
  await owner`insert into auth.users (id, email) values (${userId}, ${'test+' + userId + '@example.invalid'})`;
  const sessionId = await seedAuthSession(userId);
  const token = await signToken({ sub: userId, session_id: sessionId });
  return { userId, sessionId, token };
}

/** A token for a seeded actor (its account id and session id). */
export function tokenFor(actor: Actor): Promise<string> {
  return signToken({ sub: actor.accountId, session_id: actor.sessionId });
}

export const testEnv: Env = {
  API_DATABASE_URL,
  SUPABASE_URL,
  SUPABASE_JWT_ISSUER: ISSUER,
  REQUEST_DIGEST_KEY: 'k'.repeat(32),
  // generated per test run; never a committed secret
  PUSH_TOKEN_KEY: randomBytes(32).toString('base64'),
  VERIFY_MODE: 'fake',
  STORAGE_MODE: 'memory',
  WHATSAPP_GRAPH_VERSION: 'v27.0',
  APPLE_ENABLED: false,
};

/** Generated per test run; never a committed secret. */
export const testCodeKey = randomBytes(32);

function isolatedLimits(): Record<PublicLimitName, PublicLimit> {
  const suffix = randomUUID();
  const out = {} as Record<PublicLimitName, PublicLimit>;
  for (const [name, limit] of Object.entries(PUBLIC_LIMITS) as [PublicLimitName, PublicLimit][]) {
    out[name] = { ...limit, bucket: `${limit.bucket}:${suffix}` };
  }
  return out;
}

/** `fake` is the FakeCodeSender behind `codeSender` unless the caller passes its own. The generator is fixed at 123456. */
export function testApp(overrides: Partial<AppDeps> = {}) {
  const fake = new FakeCodeSender();
  const store = memoryObjectStore();
  const codeSender: CodeSender = overrides.codeSender ?? fake;
  const deps: AppDeps = {
    env: testEnv,
    db: createDb(API_DATABASE_URL, { max: 4 }),
    verifyJwt: createJwtVerifier({ issuer: ISSUER, audience: 'authenticated', jwks: localJwks }),
    codeSender,
    codeKey: testCodeKey,
    store,
    newCode: () => '123456',
    codeIssueFloorMs: 0,
    ...overrides,
    // Every testApp has its own limit buckets, so tests (and test files) never count against each other; a caller's
    // override replaces the whole entry and so names its own bucket.
    publicLimits: { ...isolatedLimits(), ...overrides.publicLimits },
  };
  const app = createApp(deps);
  // Test-only routes: they echo the resolved session and actor. They carry no guard of their own,
  // so they also show that the app-wide guard covers a route added after createApp.
  app.get('/api/v1/branches/:branch_id/whoami', (c) => ok(c, { session: c.get('session'), actor: c.get('actor') }));
  app.get('/api/v1/me/_whoami', (c) => ok(c, { session: c.get('session'), actor: c.get('actor') }));
  // `store` is the in-memory store (the one in deps unless the caller passed its own): tests `put` and `has` on it.
  return { app, db: deps.db, deps, codeSender, fake, store, signToken };
}
