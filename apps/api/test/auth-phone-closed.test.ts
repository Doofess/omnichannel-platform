import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { SUPABASE_URL } from './support/harness.js';

// D197: only the API sends SMS (through Twilio Verify). Supabase Auth's own phone routes must refuse a signed-in
// user, so no client can make Supabase send a code or record a phone. This runs against the real local Auth
// server, which CI does not start (it runs `supabase db start` only), so it needs the local publishable key:
// SUPABASE_PUBLISHABLE_KEY from `npx supabase status -o env` (PUBLISHABLE_KEY). Without it the suite is skipped.
const KEY = process.env['SUPABASE_PUBLISHABLE_KEY'];
const AUTH = `${SUPABASE_URL}/auth/v1`;
const PHONE = '+972500001111';

if (KEY === undefined) {
  console.warn('auth-phone-closed: SUPABASE_PUBLISHABLE_KEY is unset; skipping the local Supabase Auth checks');
}

async function call(path: string, init: { method: string; token?: string; body: unknown }): Promise<Response> {
  const headers: Record<string, string> = { apikey: KEY ?? '', 'content-type': 'application/json' };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  return fetch(`${AUTH}${path}`, { method: init.method, headers, body: JSON.stringify(init.body) });
}

describe.skipIf(KEY === undefined)('Supabase Auth sends no SMS and records no phone (D197)', () => {
  let userId = '';
  let token = '';

  beforeAll(async () => {
    const res = await call('/signup', {
      method: 'POST',
      body: { email: `closed+${randomUUID()}@example.invalid`, password: `Pw-${randomUUID()}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { access_token?: string; user?: { id?: string } };
    if (body.access_token === undefined || body.user?.id === undefined) throw new Error('signup returned no session');
    token = body.access_token;
    userId = body.user.id;
  });

  afterAll(async () => {
    if (userId !== '') await owner`delete from auth.users where id = ${userId}::uuid`;
  });

  const phoneColumns = async () => {
    const [row] = await owner<{ phone: string | null; phone_change: string | null }[]>`
      select phone, phone_change from auth.users where id = ${userId}::uuid`;
    return row;
  };

  it('PUT /user {phone} is rejected and leaves phone and phone_change empty', async () => {
    const res = await call('/user', { method: 'PUT', token, body: { phone: PHONE } });
    expect(res.ok).toBe(false);
    const row = await phoneColumns();
    expect(row?.phone ?? null).toBeNull();
    expect(row?.phone_change ?? '').toBe('');
  });

  it('POST /factors {factor_type: phone} is rejected and enrolls no factor', async () => {
    const res = await call('/factors', { method: 'POST', token, body: { factor_type: 'phone', phone: PHONE } });
    expect(res.ok).toBe(false);
    const factors = await owner`select id from auth.mfa_factors where user_id = ${userId}::uuid`;
    expect(factors).toHaveLength(0);
  });

  it('POST /otp {phone} (phone sign-in) is rejected', async () => {
    const res = await call('/otp', { method: 'POST', body: { phone: PHONE } });
    expect(res.ok).toBe(false);
  });
});
