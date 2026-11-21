import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { decodeJwt } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, registerPhone, seedBranch, seedMember, seedStaff, seedStaffActor } from '../../../tests/integration/db/support/fixtures.js';
import { supabaseSessionMinter } from '../src/auth/session-minter.js';
import { requestIdOf } from './support/desk.js';
import { SUPABASE_URL, testApp, tokenFor } from './support/harness.js';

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
  // Built in a hook, not in the suite body: the body also runs when the suite is skipped, and the minter's client
  // refuses an empty key, which failed the whole file instead of skipping it (issue #165).
  let t!: ReturnType<typeof testApp>;
  beforeAll(() => {
    t = testApp({
      sessionMinter: supabaseSessionMinter({ url: SUPABASE_URL, secretKey: SECRET_KEY ?? '' }),
      // A wide per-device limit so consecutive PIN tries of one test reach the PIN check.
      publicLimits: { pinDevice: { bucket: `pin-device:${randomUUID()}`, max: 100, windowSeconds: 1 } },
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
      expect(meData).not.toHaveProperty('phone_verification_required');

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

  it('a Windows code sign-in, PUT /auth/desktop/pin, then a PIN sign-in mints a session the API resolves', async () => {
    const b = await seedBranch();
    // A staff row with a phone and no account yet: the sign-in makes the Auth user and the account and links them. The
    // account and its Auth user stay (synthetic data on the local stack).
    const phone = randomPhone();
    const staffId = await seedStaff(b.orgId, phone);
    await owner`update app.staff_members set state = 'invited' where id = ${staffId}`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      t.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

    const install = randomUUID();
    const issued = await post(
      '/api/v1/auth/sign-in/codes',
      { phone_e164: phone, install_id: install, locale: 'he', client: 'windows' },
      { 'idempotency-key': randomBytes(16).toString('hex') },
    );
    expect(issued.status).toBe(201);
    const id = ((await issued.json()) as { data: { challenge_id: string } }).data.challenge_id;
    const signed = await post(`/api/v1/auth/sign-in/codes/${id}/verify`, { code: '123456', install_id: install });
    expect(signed.status, await signed.clone().text()).toBe(200);
    const first = ((await signed.json()) as {
      data: { account_id: string; session: { access_token: string }; device: { device_token: string } };
    }).data;
    const accountId = first.account_id;

    const put = await t.app.request('/api/v1/auth/desktop/pin', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${first.session.access_token}`,
        'idempotency-key': randomBytes(16).toString('hex'),
      },
      body: JSON.stringify({ pin: '2580' }),
    });
    expect(put.status).toBe(204);

    const pin = await post('/api/v1/auth/desktop/pin-sessions', { device_token: first.device.device_token, pin: '2580' });
    expect(pin.status, await pin.clone().text()).toBe(200);
    const out = ((await pin.json()) as { data: { access_token: string } }).data;
    const me = await t.app.request('/api/v1/me', { headers: { authorization: `Bearer ${out.access_token}` } });
    expect(me.status).toBe(200);
    const meData = ((await me.json()) as { data: Record<string, unknown> }).data;
    expect(meData['account_id']).toBe(accountId);
    expect(meData['pin_set']).toBe(true);
    const [proof] = await owner`
      select proof, assured_at from app.session_access where account_id = ${accountId}::uuid order by signed_in_at desc limit 1`;
    expect(proof!['proof']).toBe('pin');
    expect(proof!['assured_at']).toBeNull();
  });

  it('a_pin_changed_with_the_current_pin_signs_in_with_the_new_one', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await seedStaff(b.orgId, phone);
    await owner`update app.staff_members set state = 'invited' where id = ${staffId}`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      t.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const authed = (method: string, path: string, token: string, body: unknown) =>
      t.app.request(path, {
        method,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          'idempotency-key': randomBytes(16).toString('hex'),
        },
        body: JSON.stringify(body),
      });

    const install = randomUUID();
    const issued = await post(
      '/api/v1/auth/sign-in/codes',
      { phone_e164: phone, install_id: install, locale: 'he', client: 'windows' },
      { 'idempotency-key': randomBytes(16).toString('hex') },
    );
    const id = ((await issued.json()) as { data: { challenge_id: string } }).data.challenge_id;
    const signed = await post(`/api/v1/auth/sign-in/codes/${id}/verify`, { code: '123456', install_id: install });
    expect(signed.status, await signed.clone().text()).toBe(200);
    const first = ((await signed.json()) as {
      data: { account_id: string; session: { access_token: string }; device: { device_token: string } };
    }).data;
    expect((await authed('PUT', '/api/v1/auth/desktop/pin', first.session.access_token, { pin: '8642' })).status).toBe(204);

    // A PIN session (no code proved) changes the PIN with the current one.
    const viaPin = await post('/api/v1/auth/desktop/pin-sessions', { device_token: first.device.device_token, pin: '8642' });
    expect(viaPin.status, await viaPin.clone().text()).toBe(200);
    const pinned = ((await viaPin.json()) as { data: { access_token: string; device_token: string } }).data;
    const changed = await authed('POST', '/api/v1/auth/desktop/pin/change', pinned.access_token, { current_pin: '8642', pin: '9731' });
    expect(changed.status, await changed.clone().text()).toBe(204);

    const old = await post('/api/v1/auth/desktop/pin-sessions', { device_token: pinned.device_token, pin: '8642' });
    expect(old.status).toBe(401);
    const fresh = await post('/api/v1/auth/desktop/pin-sessions', { device_token: pinned.device_token, pin: '9731' });
    expect(fresh.status, await fresh.clone().text()).toBe(200);
    const out = ((await fresh.json()) as { data: { access_token: string } }).data;
    const me = await t.app.request('/api/v1/me', { headers: { authorization: `Bearer ${out.access_token}` } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { data: Record<string, unknown> }).data['account_id']).toBe(first.account_id);
  });

  it('a desk sign-in against local Auth mints a session the API resolves', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const { memberId } = await seedMember(b, { phone });
    await registerPhone(b, memberId, phone);
    const staff = await seedStaffActor(b, 'receptionist', { write: true });
    const staffToken = await tokenFor(staff);
    const post = (path: string, body: unknown) =>
      t.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    // The account, its Auth user and its desk_bind admission event stay: admission history is immutable, and the
    // data is synthetic on the local stack.
    {
      const opened = await post('/api/v1/auth/desk-sign-in', {
        branch_id: b.branchId,
        phone_e164: phone,
        install_id: randomUUID(),
        client: 'android',
      });
      expect(opened.status).toBe(201);
      const o = ((await opened.json()) as { data: { reference: string; pickup_token: string } }).data;

      const listed = await t.app.request(`/api/v1/branches/${b.branchId}/desk-verifications`, {
        headers: { authorization: `Bearer ${staffToken}`, 'x-acting-role': 'receptionist' },
      });
      const requestId = await requestIdOf(o.pickup_token);
      const item = ((await listed.json()) as { data: { items: { id: string }[] } }).data.items.find((i) => i.id === requestId);
      const approved = await t.app.request(`/api/v1/branches/${b.branchId}/desk-verifications/${item!.id}/approve`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${staffToken}`,
          'x-acting-role': 'receptionist',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ member_id: memberId, staff_id: null, reference: o.reference }),
      });
      expect(approved.status).toBe(200);

      const polled = await post('/api/v1/auth/desk-sign-in/status', { pickup_token: o.pickup_token });
      expect(polled.status).toBe(200);
      const data = ((await polled.json()) as { data: { state: string; account_id: string; session: { access_token: string } } }).data;
      const accountId = data.account_id;
      expect(data.state).toBe('approved');
      const [user] = await owner`select email from auth.users where id = ${accountId}::uuid`;
      expect(user!['email']).toBe(`${accountId}@accounts.invalid`);

      const me = await t.app.request('/api/v1/me', { headers: { authorization: `Bearer ${data.session.access_token}` } });
      expect(me.status).toBe(200);
      const meData = ((await me.json()) as { data: Record<string, unknown> }).data;
      expect(meData['account_id']).toBe(accountId);
      expect(meData).not.toHaveProperty('phone_verification_required');
      const [proof] = await owner`select proof from app.session_access where account_id = ${accountId}::uuid`;
      expect(proof!['proof']).toBe('desk');
    }
  });
});
