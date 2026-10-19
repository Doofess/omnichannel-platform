import { randomUUID } from 'node:crypto';
import { DomainError } from '@omni/booking-domain';
import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { newUser, testApp } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

interface Problem {
  code?: string;
  operation_id?: string;
}

const ROUTES = [
  ['/api/v1/me/passkey-enrollments', {}],
  [`/api/v1/me/passkey-enrollments/${randomUUID()}/verify`, { attestation: { id: 'x' } }],
  ['/api/v1/auth/passkey-signin-challenges', { client: 'android' }],
  [`/api/v1/auth/passkey-signin-challenges/${randomUUID()}/verify`, { assertion: { id: 'x' } }],
] as const;

function call(application: typeof app, path: string, token: string | null, body: unknown, key: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  if (key !== null) headers['idempotency-key'] = key;
  return application.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
}

describe('passkey stub boundary', () => {
  for (const [path, body] of ROUTES) {
    const name = path.replace(/[0-9a-f-]{36}/, ':id');

    it(`${name}: no token → 401`, async () => {
      const res = await call(app, path, null, body, randomUUID());
      expect(res.status).toBe(401);
      expect(((await res.json()) as Problem).code).toBe('UNAUTHENTICATED');
    });

    it(`${name}: a signed-out session → 401 SESSION_REVOKED`, async () => {
      const u = await newUser();
      await owner`delete from auth.sessions where id = ${u.sessionId}`;
      const res = await call(app, path, u.token, body, randomUUID());
      expect(res.status).toBe(401);
      expect(((await res.json()) as Problem).code).toBe('SESSION_REVOKED');
    });

    it(`${name}: idempotency is checked before the provider (no key → 400)`, async () => {
      const u = await newUser();
      const res = await call(app, path, u.token, body, null);
      expect(res.status).toBe(400);
      expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    it(`${name}: → 422 AUTH_METHOD_UNAVAILABLE, replayed under the same key`, async () => {
      const u = await newUser();
      const key = randomUUID();
      const first = await call(app, path, u.token, body, key);
      expect(first.status).toBe(422);
      expect(first.headers.get('content-type')).toMatch(/^application\/problem\+json/);
      const firstBody = (await first.json()) as Problem;
      expect(firstBody.code).toBe('AUTH_METHOD_UNAVAILABLE');
      const replay = await call(app, path, u.token, body, key);
      expect(replay.status).toBe(422);
      expect(((await replay.json()) as Problem).operation_id).toBe(firstBody.operation_id);
    });
  }

  it('a reused key with another body is IDEMPOTENCY_CONFLICT', async () => {
    const u = await newUser();
    const key = randomUUID();
    const path = `/api/v1/me/passkey-enrollments/${randomUUID()}/verify`;
    await call(app, path, u.token, { attestation: { a: 1 } }, key);
    const res = await call(app, path, u.token, { attestation: { a: 2 } }, key);
    expect(res.status).toBe(409);
    expect(((await res.json()) as Problem).code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('the handlers go through the PasskeyProvider, once per idempotency key', async () => {
    const calls: string[] = [];
    const unavailable = (name: string) => async (): Promise<never> => {
      calls.push(name);
      throw new DomainError('AUTH_METHOD_UNAVAILABLE');
    };
    const custom = testApp({
      passkey: {
        beginEnrollment: unavailable('begin'),
        finishEnrollment: unavailable('finish'),
        beginSignin: unavailable('begin-signin'),
        finishSignin: unavailable('finish-signin'),
      },
    });
    const u = await newUser();
    const key = randomUUID();
    await call(custom.app, ROUTES[0][0], u.token, {}, key);
    await call(custom.app, ROUTES[0][0], u.token, {}, key);
    await call(custom.app, ROUTES[1][0], u.token, ROUTES[1][1], randomUUID());
    await call(custom.app, ROUTES[2][0], u.token, ROUTES[2][1], randomUUID());
    await call(custom.app, ROUTES[3][0], u.token, ROUTES[3][1], randomUUID());
    expect(calls).toEqual(['begin', 'finish', 'begin-signin', 'finish-signin']);
    await custom.db.$client.end({ timeout: 1 });
  });

  it('a non-uuid id is NOT_FOUND', async () => {
    const u = await newUser();
    const res = await call(app, '/api/v1/me/passkey-enrollments/nope/verify', u.token, {}, randomUUID());
    expect(res.status).toBe(404);
  });
});
