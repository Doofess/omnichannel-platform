import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { SUPABASE_URL } from './support/harness.js';

// Plan R (S1 configuration 1, D376): only the API's admin minter yields a Supabase session, and Supabase Auth itself
// sends no code and records no phone (D197). This runs against the real local Auth server with the local stack's keys
// (SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY from `npx supabase status -o env`, which CI exports); without both
// the suite is skipped. The user is made exactly as the minter makes one: an admin-created synthetic
// `<id>@accounts.invalid` user, then a magic-link token verified by the publishable key. The ids R1-R11 and A1-A3 are
// the S1 checks of docs/superpowers/plans/2026-11-07-phone-sign-in-server.md. Tokens never reach a failure message.
const PUBLISHABLE = process.env['SUPABASE_PUBLISHABLE_KEY'];
const SECRET = process.env['SUPABASE_SECRET_KEY'];
const AUTH = `${SUPABASE_URL}/auth/v1`;
const PHONE = '+972500001111';

if (PUBLISHABLE === undefined || SECRET === undefined) {
  console.warn('auth-closed: SUPABASE_PUBLISHABLE_KEY or SUPABASE_SECRET_KEY is unset; skipping the local Supabase Auth checks');
}

type Json = Record<string, unknown>;

async function call(
  path: string,
  init: { method: string; key: 'publishable' | 'secret'; token?: string; body?: unknown; redirect?: 'follow' | 'manual' },
): Promise<{ status: number; body: Json; location: string | null }> {
  const key = init.key === 'secret' ? SECRET : PUBLISHABLE;
  const headers: Record<string, string> = { apikey: key ?? '', 'content-type': 'application/json' };
  headers['authorization'] = `Bearer ${init.token ?? key ?? ''}`;
  const res = await fetch(`${AUTH}${path}`, {
    method: init.method,
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    redirect: init.redirect ?? 'follow',
  });
  const text = await res.text();
  let body: Json = {};
  try {
    body = text === '' ? {} : (JSON.parse(text) as Json);
  } catch {
    body = {};
  }
  return { status: res.status, body, location: res.headers.get('location') };
}

const fresh = () => `closed+${randomUUID()}@example.invalid`;

describe.skipIf(PUBLISHABLE === undefined || SECRET === undefined)(
  'Supabase Auth: only the admin minter yields a session (plan R, S1 configuration 1)',
  () => {
    const userId = randomUUID();
    const email = `${userId}@accounts.invalid`;
    const tried: string[] = [];
    let token = '';
    let created = false;

    const usersWithEmail = async (address: string) =>
      (await owner<{ id: string }[]>`select id from auth.users where email = ${address}`).length;
    const adminUser = async () => (await call(`/admin/users/${userId}`, { method: 'GET', key: 'secret' })).body;

    beforeAll(async () => {
      const made = await call('/admin/users', { method: 'POST', key: 'secret', body: { id: userId, email, email_confirm: true } });
      created = made.status === 200;
    });

    afterAll(async () => {
      await owner`delete from auth.users where id = ${userId}::uuid or email = any(${tried}::text[])`;
    });

    it('A1-A3 the admin path still yields a session', async () => {
      expect(created).toBe(true);
      const link = await call('/admin/generate_link', { method: 'POST', key: 'secret', body: { type: 'magiclink', email } });
      expect(link.status).toBe(200);
      const props = (link.body['properties'] ?? {}) as Json;
      const hashed = (link.body['hashed_token'] ?? props['hashed_token']) as string | undefined;
      expect(typeof hashed).toBe('string');
      const verified = await call('/verify', { method: 'POST', key: 'publishable', body: { type: 'email', token_hash: hashed } });
      expect(verified.status).toBe(200);
      const access = verified.body['access_token'];
      expect(typeof access).toBe('string');
      token = access as string;
    });

    it('R1 email sign-up creates no user', async () => {
      const address = fresh();
      tried.push(address);
      const res = await call('/signup', { method: 'POST', key: 'publishable', body: { email: address, password: `Pw-${randomUUID()}` } });
      expect(res.body['access_token']).toBeUndefined();
      expect(await usersWithEmail(address)).toBe(0);
    });

    it('R2 the password grant refuses', async () => {
      const res = await call('/token?grant_type=password', {
        method: 'POST',
        key: 'publishable',
        body: { email, password: `Pw-${randomUUID()}` },
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });

    it('R3 otp creates no user', async () => {
      const address = fresh();
      tried.push(address);
      await call('/otp', { method: 'POST', key: 'publishable', body: { email: address, create_user: true } });
      expect(await usersWithEmail(address)).toBe(0);
    });

    it('R4 magiclink creates no user', async () => {
      const address = fresh();
      tried.push(address);
      await call('/magiclink', { method: 'POST', key: 'publishable', body: { email: address } });
      expect(await usersWithEmail(address)).toBe(0);
    });

    it('R5 recover answers and yields no session', async () => {
      const res = await call('/recover', { method: 'POST', key: 'publishable', body: { email } });
      // The status is recorded, not judged: the address cannot receive mail (S1 saw 400 and 429).
      console.info(`auth-closed: R5 recover answered ${res.status}`);
      expect(res.body['access_token']).toBeUndefined();
    });

    it('R6 a password set through PUT /user cannot sign in', async () => {
      expect(token).not.toBe('');
      const password = `Pw-${randomUUID()}`;
      await call('/user', { method: 'PUT', key: 'publishable', token, body: { password } });
      const grant = await call('/token?grant_type=password', { method: 'POST', key: 'publishable', body: { email, password } });
      expect(grant.status).toBeGreaterThanOrEqual(400);
      expect(grant.status).toBeLessThan(500);
      expect(grant.body['access_token']).toBeUndefined();
    });

    it('R7 PUT /user cannot change the email', async () => {
      expect(token).not.toBe('');
      const address = fresh();
      tried.push(address);
      await call('/user', { method: 'PUT', key: 'publishable', token, body: { email: address } });
      const user = await adminUser();
      expect(user['email']).toBe(email);
      expect(user['new_email'] ?? '').toBe('');
    });

    it('R8 the id_token grant refuses', async () => {
      const res = await call('/token?grant_type=id_token', { method: 'POST', key: 'publishable', body: { provider: 'google', id_token: 'x' } });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });

    it('R9 anonymous sign-up refuses', async () => {
      const res = await call('/signup', { method: 'POST', key: 'publishable', body: {} });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(res.body['access_token']).toBeUndefined();
    });

    it('R10 identity linking refuses', async () => {
      expect(token).not.toBe('');
      const res = await call('/user/identities/authorize?provider=google', {
        method: 'GET',
        key: 'publishable',
        token,
        redirect: 'manual',
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });

    it('R11 PUT /user cannot set a phone', async () => {
      expect(token).not.toBe('');
      const res = await call('/user', { method: 'PUT', key: 'publishable', token, body: { phone: PHONE } });
      expect(res.status).toBeGreaterThanOrEqual(400);
      const [row] = await owner<{ phone: string | null; phone_change: string | null }[]>`
        select phone, phone_change from auth.users where id = ${userId}::uuid`;
      expect(row?.phone ?? null).toBeNull();
      expect(row?.phone_change ?? '').toBe('');
    });

    it('POST /factors {factor_type: phone} is rejected and enrolls no factor (D197)', async () => {
      expect(token).not.toBe('');
      const res = await call('/factors', { method: 'POST', key: 'publishable', token, body: { factor_type: 'phone', phone: PHONE } });
      expect(res.status).toBeGreaterThanOrEqual(400);
      const factors = await owner`select id from auth.mfa_factors where user_id = ${userId}::uuid`;
      expect(factors).toHaveLength(0);
    });

    it('POST /otp {phone} (phone sign-in) is rejected (D197)', async () => {
      const res = await call('/otp', { method: 'POST', key: 'publishable', body: { phone: PHONE } });
      expect(res.status).toBeGreaterThanOrEqual(400);
    });
  },
);
