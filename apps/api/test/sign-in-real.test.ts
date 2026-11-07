import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { decodeJwt } from 'jose';
import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, registerPhone, seedBranch, seedMember } from '../../../tests/integration/db/support/fixtures.js';
import { supabaseSessionMinter } from '../src/auth/session-minter.js';
import { SUPABASE_URL, testApp } from './support/harness.js';

// Phone sign-in server plan, Task 2, against the local Supabase Auth server: the account's Auth user is made by the
// admin API with the synthetic email, and the minted session is a real GoTrue session. The local stack's secret key
// comes through the environment only (SUPABASE_SECRET_KEY from `npx supabase status -o env`); CI starts the database
// only, so there the suite is skipped.

const SECRET_KEY = process.env['SUPABASE_SECRET_KEY'];
if (SECRET_KEY === undefined) {
  console.warn('sign-in-real: SUPABASE_SECRET_KEY is unset; skipping the real Auth sign-in test');
}

type Json = { data: { account_id: string; session: { access_token: string } } };

describe.skipIf(SECRET_KEY === undefined)('phone sign-in against local Auth', () => {
  const t = testApp({
    sessionMinter: supabaseSessionMinter({ url: SUPABASE_URL, secretKey: SECRET_KEY ?? '' }),
    // GoTrue signs with its own key, so the claims are read rather than verified (the token came from the Auth server
    // a moment ago in this test).
    verifyJwt: async (token) => {
      const claims = decodeJwt(token);
      return {
        sub: claims.sub ?? '',
        sessionId: String(claims['session_id'] ?? ''),
        aal: String(claims['aal'] ?? 'aal1'),
        iat: claims.iat ?? 0,
        exp: claims.exp ?? 0,
      };
    },
  });
  afterAll(async () => {
    await t.db.$client.end({ timeout: 1 });
  });

  async function signIn(phone: string): Promise<Json['data']> {
    const install = randomUUID();
    const issued = await t.app.request('/api/v1/auth/sign-in/codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
      body: JSON.stringify({ phone_e164: phone, install_id: install, locale: 'he', client: 'android' }),
    });
    expect(issued.status).toBe(201);
    const id = ((await issued.json()) as { data: { challenge_id: string } }).data.challenge_id;
    const res = await t.app.request(`/api/v1/auth/sign-in/codes/${id}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: '123456', install_id: install }),
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as Json).data;
  }

  it('a phone sign-in against local Auth creates <id>@accounts.invalid, mints a session the API resolves, and a second sign-in reuses the account', async () => {
    const admin = createClient(SUPABASE_URL, SECRET_KEY ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId, phone);

    let accountId = '';
    try {
      const first = await signIn(phone);
      accountId = first.account_id;
      const [user] = await owner`select email from auth.users where id = ${accountId}::uuid`;
      expect(user!['email']).toBe(`${accountId}@accounts.invalid`);

      const me = await t.app.request('/api/v1/me', { headers: { authorization: `Bearer ${first.session.access_token}` } });
      expect(me.status).toBe(200);
      const meData = ((await me.json()) as { data: Record<string, unknown> }).data;
      expect(meData['account_id']).toBe(accountId);
      expect(meData['phone_verification_required']).toBe(false);

      const second = await signIn(phone);
      expect(second.account_id).toBe(accountId);
      expect((await owner`select count(*)::int as n from auth.users where email like ${'%' + accountId + '%'}`)[0]!['n']).toBe(1);
      expect((await owner`select count(*)::int as n from app.session_access where account_id = ${accountId}::uuid`)[0]!['n']).toBe(2);
    } finally {
      if (accountId !== '') {
        await owner`delete from app.session_access where account_id = ${accountId}::uuid`;
        await owner`delete from app.app_accounts where id = ${accountId}::uuid`;
        await admin.auth.admin.deleteUser(accountId);
      }
    }
  });
});
