import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, errors, exportJWK, generateKeyPair, type JWK } from 'jose';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { isRecoveryAllowed } from '../src/auth/actor.js';
import { createJwtVerifier } from '../src/auth/jwt.js';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  ISSUER,
  KID,
  localJwks,
  newUnregisteredUser,
  newUser,
  publicJwk,
  signToken,
  testApp,
} from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const WHOAMI = '/api/v1/me/_whoami';
const get = (token?: string, path = WHOAMI) =>
  app.request(path, token === undefined ? {} : { headers: { authorization: `Bearer ${token}` } });

async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  const body = (await res.json()) as { code: string };
  expect(body.code).toBe(code);
}

const b64url = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

async function count(query: Promise<unknown>): Promise<number> {
  const rows = (await query) as { n: number }[];
  return rows[0]?.n ?? -1;
}

describe('bearer token', () => {
  it('valid token → 200 with the account actor', async () => {
    const { userId, sessionId, token } = await newUser();
    const res = await get(token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { actor: Record<string, unknown>; session: Record<string, unknown> };
    };
    expect(body.data.actor).toEqual({ accountId: userId, sessionId, role: 'account' });
    expect(body.data.session).toMatchObject({ accountId: userId, sessionId, accessState: 'enabled' });
  });

  it('missing bearer → 401 UNAUTHENTICATED', async () => {
    await expectProblem(await get(undefined), 401, 'UNAUTHENTICATED');
  });

  it.each(['Basic abc', 'Bearer', 'Bearer ', 'Bearer a b', 'token abc'])(
    'malformed Authorization %j → 401',
    async (header) => {
      const res = await app.request(WHOAMI, { headers: { authorization: header } });
      await expectProblem(res, 401, 'UNAUTHENTICATED');
    },
  );
});

describe('token verification', () => {
  it('rejects symmetric and unsigned tokens', async () => {
    const { userId, sessionId } = await newUser();
    const claims = { sub: userId, session_id: sessionId };
    const secret = new TextEncoder().encode('any-shared-secret-of-sufficient-length-0123');
    const hs256 = await signToken(claims, { alg: 'HS256', key: secret });
    // Algorithm confusion: the public EC coordinate used as an HMAC secret.
    const confused = await signToken(claims, {
      alg: 'HS256',
      key: new TextEncoder().encode(String(publicJwk.x)),
    });
    const now = Math.floor(Date.now() / 1000);
    const payload = b64url({
      ...claims,
      iss: ISSUER,
      aud: 'authenticated',
      role: 'authenticated',
      iat: now,
      exp: now + 3600,
    });
    const none = `${b64url({ alg: 'none', typ: 'JWT', kid: KID })}.${payload}.`;
    const noneUpper = `${b64url({ alg: 'None', typ: 'JWT' })}.${payload}.`;
    const noneSigned = `${b64url({ alg: 'none', typ: 'JWT' })}.${payload}.${Buffer.from('x').toString('base64url')}`;
    for (const t of [hs256, confused, none, noneUpper, noneSigned]) {
      await expectProblem(await get(t), 401, 'UNAUTHENTICATED');
    }
  });

  it('an oct key in the JWKS cannot verify HS256 (algorithm allowlist)', async () => {
    const secret = 'shared-secret-for-hs256-0123456789abcdef';
    const oct: JWK = {
      kty: 'oct',
      k: Buffer.from(secret).toString('base64url'),
      kid: KID,
      alg: 'HS256',
      use: 'sig',
    };
    const poisoned = testApp({
      verifyJwt: createJwtVerifier({
        issuer: ISSUER,
        audience: 'authenticated',
        jwks: createLocalJWKSet({ keys: [oct] }),
      }),
    });
    try {
      const { userId, sessionId } = await newUser();
      const token = await signToken(
        { sub: userId, session_id: sessionId },
        { alg: 'HS256', key: new TextEncoder().encode(secret) },
      );
      const res = await poisoned.app.request(WHOAMI, { headers: { authorization: `Bearer ${token}` } });
      await expectProblem(res, 401, 'UNAUTHENTICATED');
    } finally {
      await poisoned.db.$client.end({ timeout: 1 });
    }
  });

  it('a validly signed token with an algorithm outside the allowlist → 401', async () => {
    // Only the ['ES256','RS256'] allowlist stops this: the key is in the JWKS and the signature is good.
    const es384 = await generateKeyPair('ES384');
    const jwk: JWK = { ...(await exportJWK(es384.publicKey)), kid: 'es384', alg: 'ES384', use: 'sig' };
    const wide = testApp({
      verifyJwt: createJwtVerifier({
        issuer: ISSUER,
        audience: 'authenticated',
        jwks: createLocalJWKSet({ keys: [publicJwk, jwk] }),
      }),
    });
    try {
      const { userId, sessionId } = await newUser();
      const claims = { sub: userId, session_id: sessionId };
      const good = await signToken(claims);
      const off = await signToken(claims, { alg: 'ES384', key: es384.privateKey, kid: 'es384' });
      const ok = await wide.app.request(WHOAMI, { headers: { authorization: `Bearer ${good}` } });
      expect(ok.status).toBe(200);
      const res = await wide.app.request(WHOAMI, { headers: { authorization: `Bearer ${off}` } });
      await expectProblem(res, 401, 'UNAUTHENTICATED');
    } finally {
      await wide.db.$client.end({ timeout: 1 });
    }
  });

  it('wrong issuer / audience / expired / no expiry → 401', async () => {
    const { userId, sessionId } = await newUser();
    const c = { sub: userId, session_id: sessionId };
    const past = Math.floor(Date.now() / 1000) - 60;
    const tokens = [
      await signToken({ ...c, iss: 'https://evil.example.invalid/auth/v1' }),
      await signToken({ ...c, aud: 'anon' }),
      await signToken({ ...c, aud: undefined }),
      await signToken({ ...c, exp: past, iat: past - 3600 }),
      await signToken({ ...c, exp: undefined }),
      await signToken({ ...c, iat: undefined }),
    ];
    for (const t of tokens) await expectProblem(await get(t), 401, 'UNAUTHENTICATED');
  });

  it('unknown kid and wrong signing key → 401', async () => {
    const { userId, sessionId } = await newUser();
    const c = { sub: userId, session_id: sessionId };
    const other = await generateKeyPair('ES256');
    expect(await exportJWK(other.publicKey)).not.toMatchObject({ x: publicJwk.x });
    await expectProblem(await get(await signToken(c, { kid: 'unknown-kid' })), 401, 'UNAUTHENTICATED');
    await expectProblem(await get(await signToken(c, { key: other.privateKey })), 401, 'UNAUTHENTICATED');
  });

  it('missing or malformed session_id / sub, non-authenticated role, anonymous → 401', async () => {
    const { userId, sessionId } = await newUser();
    const tokens = [
      await signToken({ sub: userId, session_id: undefined }),
      await signToken({ sub: userId, session_id: 'not-a-uuid' }),
      await signToken({ sub: 'not-a-uuid', session_id: sessionId }),
      await signToken({ sub: userId, session_id: sessionId, role: 'anon' }),
      await signToken({ sub: userId, session_id: sessionId, role: 'service_role' }),
      await signToken({ sub: userId, session_id: sessionId, is_anonymous: true }),
    ];
    for (const t of tokens) await expectProblem(await get(t), 401, 'UNAUTHENTICATED');
  });

  it('the harness JWKS verifies a well-formed token directly', async () => {
    const verify = createJwtVerifier({ issuer: ISSUER, audience: 'authenticated', jwks: localJwks });
    const sub = randomUUID();
    const session_id = randomUUID();
    const v = await verify(await signToken({ sub, session_id, aal: 'aal2' }));
    expect(v).toMatchObject({ sub, sessionId: session_id, aal: 'aal2' });
    expect(typeof v.iat).toBe('number');
    expect(typeof v.exp).toBe('number');
  });

  it('rejected tokens register nothing', async () => {
    const { userId, sessionId } = await newUnregisteredUser();
    const bad = await signToken({ sub: userId, session_id: sessionId, iss: 'https://evil.example.invalid' });
    await expectProblem(await get(bad), 401, 'UNAUTHENTICATED');
    expect(await count(owner`select count(*)::int as n from app.app_accounts where id = ${userId}`)).toBe(0);
  });
});

describe('session fence', () => {
  it('first request registers account and session', async () => {
    const { userId, sessionId, token } = await newUnregisteredUser();
    const res = await get(token);
    expect(res.status).toBe(200);
    const [acct] = await owner`
      select security_epoch::int as e, access_state from app.app_accounts where id = ${userId}`;
    expect(acct).toEqual({ e: 0, access_state: 'enabled' });
    const [s] = await owner`
      select account_id, state, staff_assurance, security_epoch::int as e,
             expires_at > now() + interval '29 days' as long_lived,
             abs(extract(epoch from signed_in_at) - extract(epoch from now())) < 60 as recent
      from app.session_access where id = ${sessionId}`;
    expect(s).toEqual({
      account_id: userId,
      state: 'valid',
      staff_assurance: 'none',
      e: 0,
      long_lived: true,
      recent: true,
    });
  });

  it('a second request reuses the rows', async () => {
    const { sessionId, token } = await newUnregisteredUser();
    expect((await get(token)).status).toBe(200);
    expect((await get(token)).status).toBe(200);
    expect(await count(owner`select count(*)::int as n from app.session_access where id = ${sessionId}`)).toBe(1);
  });

  it('concurrent first requests both succeed', async () => {
    const { token } = await newUnregisteredUser();
    const results = await Promise.all([get(token), get(token), get(token)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
  });

  it('epoch bump revokes old session', async () => {
    const { userId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`update app.app_accounts set security_epoch = security_epoch + 1 where id = ${userId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('deleted auth.sessions row → SESSION_REVOKED', async () => {
    const { sessionId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`delete from auth.sessions where id = ${sessionId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('a session unknown to Supabase Auth registers nothing', async () => {
    const { userId, sessionId, token } = await newUnregisteredUser();
    await owner`delete from auth.sessions where id = ${sessionId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
    expect(await count(owner`select count(*)::int as n from app.app_accounts where id = ${userId}`)).toBe(0);
    expect(await count(owner`select count(*)::int as n from app.session_access where id = ${sessionId}`)).toBe(0);
  });

  it('a session id owned by another user → SESSION_REVOKED, nothing registered', async () => {
    const victim = await newUnregisteredUser();
    const attacker = await newUnregisteredUser();
    const token = await signToken({ sub: attacker.userId, session_id: victim.sessionId });
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
    expect(
      await count(owner`select count(*)::int as n from app.session_access where id = ${victim.sessionId}`),
    ).toBe(0);
  });

  it('auth.sessions past not_after → SESSION_REVOKED', async () => {
    const { sessionId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`update auth.sessions set not_after = now() - interval '1 minute' where id = ${sessionId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('session_access state revoked → SESSION_REVOKED', async () => {
    const { sessionId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`update app.session_access set state = 'revoked' where id = ${sessionId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('session_access past expires_at → SESSION_REVOKED', async () => {
    const { sessionId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`
      update app.session_access
      set signed_in_at = now() - interval '2 days', expires_at = now() - interval '1 day'
      where id = ${sessionId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('access_state disabled → SESSION_REVOKED', async () => {
    const { userId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${userId}`;
    await expectProblem(await get(token), 401, 'SESSION_REVOKED');
  });

  it('access_state recovery_locked → RECOVERY_IN_PROGRESS outside /me and signout', async () => {
    const { userId, token } = await newUser();
    expect((await get(token)).status).toBe(200);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${userId}`;
    await expectProblem(await get(token), 409, 'RECOVERY_IN_PROGRESS');
  });

  it('recovery_locked allows only GET /me and POST /auth/signout', () => {
    expect(isRecoveryAllowed('GET', '/api/v1/me')).toBe(true);
    expect(isRecoveryAllowed('POST', '/api/v1/auth/signout')).toBe(true);
    expect(isRecoveryAllowed('POST', '/api/v1/me')).toBe(false);
    expect(isRecoveryAllowed('GET', '/api/v1/me/preferences')).toBe(false);
    expect(isRecoveryAllowed('GET', '/api/v1/me/')).toBe(false);
    expect(isRecoveryAllowed('GET', '/api/v1/auth/signout')).toBe(false);
    expect(isRecoveryAllowed('GET', '/api/v1/branches/x/whoami')).toBe(false);
  });
});

describe('JWKS unavailable is a retry, not a rejection', () => {
  const failing = (err: unknown) => {
    const calls = { n: 0 };
    const jwks = (async () => {
      calls.n += 1;
      throw err;
    }) as unknown as Parameters<typeof createJwtVerifier>[0]['jwks'];
    return { jwks, calls };
  };

  const causes: [string, () => unknown][] = [
    ['a JWKS timeout', () => new errors.JWKSTimeout()],
    ['a non-2xx answer', () => new errors.JOSEError('Expected 200 OK from the JSON Web Key Set HTTP response')],
    ['an unusable JWKS document', () => new errors.JWKSInvalid('JSON Web Key Set malformed')],
    ['a network failure', () => new TypeError('fetch failed')],
    ['an aborted fetch', () => new DOMException('This operation was aborted', 'AbortError')],
    ['a fetch timeout', () => new DOMException('The operation timed out', 'TimeoutError')],
  ];

  it.each(causes)('%s → 503 TEMPORARILY_UNAVAILABLE with Retry-After', async (_name, make) => {
    const { jwks } = failing(make());
    const flaky = testApp({ verifyJwt: createJwtVerifier({ issuer: ISSUER, audience: 'authenticated', jwks }) });
    try {
      const { userId, sessionId } = await newUnregisteredUser();
      const token = await signToken({ sub: userId, session_id: sessionId });
      const res = await flaky.app.request(WHOAMI, { headers: { authorization: `Bearer ${token}` } });
      await expectProblem(res, 503, 'TEMPORARILY_UNAVAILABLE');
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      // nothing was registered for a request that could not be judged
      expect(await count(owner`select count(*)::int as n from app.app_accounts where id = ${userId}`)).toBe(0);
    } finally {
      await flaky.db.$client.end({ timeout: 1 });
    }
  });

  it.each([
    ['a plain Error', () => new Error('resolver bug')],
    ['a RangeError', () => new RangeError('bad index')],
    ['a generic JOSE error that is not the non-2xx answer', () => new errors.JOSEError('something else')],
    ['a thrown string', () => 'oops'],
  ] as [string, () => unknown][])('%s from the key resolver → 500 INTERNAL_ERROR, logged, never 401 or 503', async (_n, make) => {
    const { jwks } = failing(make());
    const flaky = testApp({ verifyJwt: createJwtVerifier({ issuer: ISSUER, audience: 'authenticated', jwks }) });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { userId, sessionId } = await newUnregisteredUser();
      const token = await signToken({ sub: userId, session_id: sessionId });
      const res = await flaky.app.request(WHOAMI, { headers: { authorization: `Bearer ${token}` } });
      await expectProblem(res, 500, 'INTERNAL_ERROR');
      expect(log).toHaveBeenCalledWith(expect.stringContaining('jwks_resolver_error'));
      expect(await count(owner`select count(*)::int as n from app.app_accounts where id = ${userId}`)).toBe(0);
    } finally {
      log.mockRestore();
      await flaky.db.$client.end({ timeout: 1 });
    }
  });

  it('an unknown key id stays 401 (JWKSNoMatchingKey)', async () => {
    const { jwks } = failing(new errors.JWKSNoMatchingKey());
    const verify = createJwtVerifier({ issuer: ISSUER, audience: 'authenticated', jwks });
    const token = await signToken({ sub: randomUUID(), session_id: randomUUID() });
    await expect(verify(token)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('a bad signature, an expired token and wrong claims stay 401 with the key set healthy', async () => {
    const verify = createJwtVerifier({ issuer: ISSUER, audience: 'authenticated', jwks: localJwks });
    const sub = randomUUID();
    const session_id = randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const good = await signToken({ sub, session_id });
    const tampered = `${good.slice(0, -4)}AAAA`;
    const bad = [
      tampered,
      await signToken({ sub, session_id, exp: now - 60 }),
      await signToken({ sub, session_id, iss: 'https://evil.example.invalid' }),
      await signToken({ sub, session_id, role: 'anon' }),
    ];
    for (const t of bad) await expect(verify(t)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});
