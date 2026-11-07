import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES } from '../src/app.js';
import { testApp } from './support/harness.js';

const UUID = randomUUID();
const concrete = (path: string) => path.replace(/:[A-Za-z_]+(\{[^}]*\})?/g, UUID).replace(/\*/g, 'x');

describe('every /api/v1 route is authenticated unless it is on the public allowlist', () => {
  const { app, db } = testApp();
  // Routes a later task adds after createApp are covered the same way.
  app.get('/api/v1/future-route', (c) => c.json({ reached: true }));
  app.post('/api/v1/branches/:branch_id/future-route', (c) => c.json({ reached: true }));

  const isPublic = (method: string, path: string) =>
    PUBLIC_ROUTES.some((r) => r.method === method && r.path === path);
  const routes = app.routes.filter((r) => r.method !== 'ALL' && r.path.startsWith('/api/v1'));

  it('the public allowlist is exactly the configuration, the branch page reads, the desktop device-token routes and the phone sign-in routes', () => {
    expect(PUBLIC_ROUTES).toEqual([
      { method: 'GET', path: '/api/v1/auth/configuration' },
      { method: 'GET', path: '/api/v1/public/branches' },
      { method: 'GET', path: '/api/v1/public/branches/:branch_id' },
      { method: 'POST', path: '/api/v1/auth/desktop/quick-challenges' },
      { method: 'POST', path: '/api/v1/auth/desktop/quick-sessions' },
      { method: 'POST', path: '/api/v1/auth/desktop/devices/revoke' },
      { method: 'POST', path: '/api/v1/auth/sign-in/codes' },
      { method: 'POST', path: '/api/v1/auth/sign-in/codes/:id/verify' },
      { method: 'POST', path: '/api/v1/auth/desk-sign-in' },
      { method: 'POST', path: '/api/v1/auth/desk-sign-in/status' },
      { method: 'POST', path: '/api/v1/auth/desk-sign-in/withdraw' },
      { method: 'POST', path: '/api/v1/auth/desktop/pin-sessions' },
    ]);
  });

  it('the walk covers the mounted routes', () => {
    expect(routes.length).toBeGreaterThan(20);
    expect(routes.some((r) => r.path === '/api/v1/operations/:id')).toBe(true);
  });

  it.each(routes.filter((r) => !isPublic(r.method, r.path)).map((r) => [r.method, r.path] as const))(
    '%s %s answers 401 without a token',
    async (method, path) => {
      const init: RequestInit = {
        method,
        headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      };
      if (method !== 'GET' && method !== 'HEAD') init.body = '{}';
      const res = await app.request(concrete(path), init);
      expect(res.status).toBe(401);
      expect(((await res.json()) as { code: string }).code).toBe('UNAUTHENTICATED');
    },
  );

  it('a malformed token is rejected on every protected route class, not only a missing one', async () => {
    for (const [method, path] of [
      ['GET', '/api/v1/me'],
      ['POST', '/api/v1/auth/signout'],
      ['GET', `/api/v1/branches/${UUID}/whoami`],
      ['GET', '/api/v1/future-route'],
    ] as const) {
      const res = await app.request(path, { method, headers: { authorization: 'Bearer not-a-jwt' } });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it('an unknown path under /api/v1 does not reveal itself without a token', async () => {
    const res = await app.request('/api/v1/no-such-thing');
    expect(res.status).toBe(401);
  });

  it('the public route needs no token', async () => {
    const res = await app.request('/api/v1/auth/configuration');
    expect(res.status).toBe(200);
  });

  it('closes the pool', async () => {
    await db.$client.end({ timeout: 1 });
  });
});
