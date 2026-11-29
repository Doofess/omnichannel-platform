import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, STAFF_ROLES } from '@omni/booking-domain';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedSession,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { newUser, testApp, tokenFor } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

interface Problem {
  code?: string;
  current_version?: number;
  field_errors?: { field: string; message: string }[];
}
interface Envelope<T = Record<string, unknown>> {
  data?: T;
  request_id?: string;
}

function call(method: string, path: string, token: string | null, body?: unknown, key: string | null = randomUUID()) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  if (key !== null && method !== 'GET') headers['idempotency-key'] = key;
  return app.request(`/api/v1${path}`, {
    method,
    headers,
    ...(body === undefined || method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}
async function expectProblem(res: Response, status: number, code: string): Promise<Problem> {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  const p = (await res.json()) as Problem;
  expect(p.code).toBe(code);
  return p;
}
async function me(token: string): Promise<Record<string, unknown>> {
  const res = await call('GET', '/me', token);
  expect(res.status).toBe(200);
  return ((await res.json()) as Envelope).data ?? {};
}
function actorToken(a: Actor): Promise<string> {
  return tokenFor(a);
}

describe('GET /auth/configuration', () => {
  it('is public and has no signup_methods', async () => {
    const res = await call('GET', '/auth/configuration', null);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const data = ((await res.json()) as Envelope).data;
    expect(data).toEqual({ passkey_supported: false, phone_code_digits: 6 });
    expect(data).not.toHaveProperty('signup_methods');
    expect(data).not.toHaveProperty('auth_context_id');
  });

  it('ignores a bad Authorization header (no token is checked)', async () => {
    const res = await call('GET', '/auth/configuration', 'not-a-jwt');
    expect(res.status).toBe(200);
  });

  it('every other account route needs a token', async () => {
    for (const [method, path] of [
      ['GET', '/me'],
      ['PUT', '/me/signup-profile'],
      ['PATCH', '/me/preferences'],
      ['POST', '/auth/signout'],
    ] as const) {
      await expectProblem(await call(method, path, null, {}), 401, 'UNAUTHENTICATED');
    }
  });
});

describe('GET /me', () => {
  it('a new account, linked to no person, has no form (details null) and no verified phone', async () => {
    const u = await newUser();
    const data = await me(u.token);
    expect(data).toEqual({
      account_id: u.userId,
      account_version: 1,
      language: 'he',
      // D464 ruling 1: the details form is for an account linked to a person; this one waits for admission.
      profile_completion_required: false,
      details: null,
      verified_phone_e164: null,
      branches: [],
      capabilities: [],
      passkey_enrollment_available: false,
      pin_set: false,
    });
  });

  it('flags clear once a form of address is set and the phone is verified', async () => {
    const u = await seedVerifiedActor();
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${u.accountId}`;
    const data = await me(await actorToken(u));
    expect(data['profile_completion_required']).toBe(false);
    expect(data['verified_phone_e164']).toEqual(expect.stringMatching(/^\+\d{8,15}$/));
    expect(data['form_of_address']).toBe('feminine');
  });

  it('after admission lists the branch as admitted with member_id', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const data = await me(await actorToken(m));
    expect(data['branches']).toEqual([
      {
        branch_id: b.branchId,
        admission: 'admitted',
        member_id: m.memberId,
        member_active: true,
        member_display_name: expect.any(String),
        member_first_name: expect.any(String),
        staff_roles: [],
        staff_access_off: false,
        branch_name_he: expect.any(String),
        signed_out: false,
      },
    ]);
  });

  it('a member branch entry carries the customer display name (L12)', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const [c] = await owner`
      select c.display_name as n from app.member_records r
        join app.customers c on c.organization_id = r.organization_id and c.id = r.customer_id
       where r.id = ${m.memberId}`;
    const rows = (await me(await actorToken(m)))['branches'] as Record<string, unknown>[];
    expect(c?.['n']).toEqual(expect.any(String));
    expect(rows[0]?.['member_display_name']).toBe(c?.['n']);
  });

  it('member_display_name_in_viewer_language (L16)', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    await owner`
      update app.customers set name_he = ${'דנה לוי'}, name_en = 'Dana Levi'
      where id = (select customer_id from app.member_records where id = ${m.memberId})`;
    const shown = async () => ((await me(await actorToken(m)))['branches'] as Record<string, unknown>[])[0]?.['member_display_name'];
    expect(await shown()).toBe('דנה לוי');
    await owner`update app.app_accounts set preferred_language = 'en' where id = ${m.accountId}`;
    expect(await shown()).toBe('Dana Levi');
    // no English name: the Hebrew one is shown to an English viewer
    await owner`
      update app.customers set name_en = null
      where id = (select customer_id from app.member_records where id = ${m.memberId})`;
    expect(await shown()).toBe('דנה לוי');
  });

  it('first_names_in_viewer_language (Q1)', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer');
    const m = await seedMemberActor(b);
    await owner`
      update app.staff_members
         set first_name_he = ${'אנה מריה'}, last_name_he = ${'כהן'}, first_name_en = 'Anna', last_name_en = 'Cohen'
       where id = ${s.staffId!}`;
    await owner`
      update app.customers
         set first_name_he = ${'אנה מריה'}, last_name_he = ${'כהן'}, first_name_en = 'Anna', last_name_en = 'Cohen'
       where id = (select customer_id from app.member_records where id = ${m.memberId})`;
    const entry = async (a: Actor) => ((await me(await actorToken(a)))['branches'] as Record<string, unknown>[])[0]!;
    // a first name with a space survives whole (Review Focus 4)
    expect(await entry(s)).toMatchObject({ staff_display_name: 'אנה מריה כהן', staff_first_name: 'אנה מריה' });
    expect(await entry(m)).toMatchObject({ member_display_name: 'אנה מריה כהן', member_first_name: 'אנה מריה' });
    await owner`update app.app_accounts set preferred_language = 'en' where id in (${s.accountId}, ${m.accountId})`;
    expect(await entry(s)).toMatchObject({ staff_display_name: 'Anna Cohen', staff_first_name: 'Anna' });
    expect(await entry(m)).toMatchObject({ member_display_name: 'Anna Cohen', member_first_name: 'Anna' });
    // no English name: the Hebrew first name is shown to an English viewer
    await owner`
      update app.customers set first_name_en = null, last_name_en = null
       where id = (select customer_id from app.member_records where id = ${m.memberId})`;
    expect((await entry(m))['member_first_name']).toBe('אנה מריה');
  });

  it('no_name_leaves_the_first_name_out (Q1)', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer', { displayName: null });
    const m = await seedMemberActor(b, { displayName: null });
    const entry = async (a: Actor) => ((await me(await actorToken(a)))['branches'] as Record<string, unknown>[])[0]!;
    expect(await entry(s)).not.toHaveProperty('staff_first_name');
    expect(await entry(m)).not.toHaveProperty('member_first_name');
  });

  it('the session carries the language and the account actor carries viewerLang (L16)', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const who = async () => {
      const res = await app.request('/api/v1/me/_whoami', { headers: { authorization: `Bearer ${await actorToken(m)}` } });
      return ((await res.json()) as { data: { session: { language: string }; actor: { viewerLang?: string } } }).data;
    };
    expect(await who()).toMatchObject({ session: { language: 'he' }, actor: { viewerLang: 'he' } });
    await owner`update app.app_accounts set preferred_language = 'en' where id = ${m.accountId}`;
    expect(await who()).toMatchObject({ session: { language: 'en' }, actor: { viewerLang: 'en' } });
    const res = await app.request(`/api/v1/branches/${b.branchId}/whoami`, {
      headers: { authorization: `Bearer ${await actorToken(m)}`, 'x-acting-role': 'member' },
    });
    expect(((await res.json()) as { data: { actor: { viewerLang?: string } } }).data.actor.viewerLang).toBe('en');
  });

  it('a staff-only account has no member_display_name (L12)', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer');
    const rows = (await me(await actorToken(s)))['branches'] as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('member_display_name');
  });

  it('a revoked binding has no member_display_name (L12)', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test' where account_id = ${m.accountId}`;
    const rows = (await me(await actorToken(m)))['branches'] as Record<string, unknown>[];
    expect(rows[0]).not.toHaveProperty('member_display_name');
  });

  it('shows an inactive member as admitted with member_active false', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    await owner`update app.member_records set active = false where id = ${m.memberId}`;
    const data = await me(await actorToken(m));
    expect((data['branches'] as { member_active: boolean }[])[0]?.member_active).toBe(false);
  });

  it('lists a pending branch after a pending admission check, with nothing about the registry', async () => {
    const b = await seedBranch();
    const u = await seedVerifiedActor();
    const token = await actorToken(u);
    const check = await call('POST', '/me/admission-checks', token, { branch_id: b.branchId });
    expect(((await check.json()) as Envelope).data?.['state']).toBe('pending');
    const data = await me(token);
    expect(data['branches']).toEqual([
      { branch_id: b.branchId, admission: 'pending', staff_roles: [], staff_access_off: false, branch_name_he: expect.any(String), signed_out: false },
    ]);
  });

  it('a revoked binding lists the branch as revoked, with no member', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test' where account_id = ${m.accountId}`;
    const data = await me(await actorToken(m));
    expect(data['branches']).toEqual([
      { branch_id: b.branchId, admission: 'revoked', staff_roles: [], staff_access_off: false, branch_name_he: expect.any(String), signed_out: false },
    ]);
  });

  it('for staff lists roles; one entry per branch', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true });
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${s.staffId ?? null}, 'trainer', true, false)`;
    const data = await me(await actorToken(s));
    expect(data['branches']).toEqual([{ branch_id: b.branchId, staff_roles: ['manager', 'trainer'], staff_id: s.staffId, staff_display_name: expect.any(String), staff_first_name: expect.any(String), role_permissions: [{ role: 'manager', permissions: expect.any(Array) }, { role: 'trainer', permissions: expect.any(Array) }], staff_phone_ok: true, staff_access_off: false, branch_name_he: expect.any(String), signed_out: false }]);
  });

  it('a staff entry carries staff_phone_ok', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer');
    const token = await actorToken(s);
    const entry = async () => ((await me(token))['branches'] as Record<string, unknown>[]).find((e) => e['branch_id'] === b.branchId)!;
    expect((await entry())['staff_phone_ok']).toBe(true);
    // the staff row's phone no longer matches the account's verified phone
    await owner`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${s.staffId!}`;
    expect((await entry())['staff_phone_ok']).toBe(false);
    // a member-only entry has no staff_phone_ok
    const m = await seedMemberActor(b);
    const mine = ((await me(await actorToken(m)))['branches'] as Record<string, unknown>[])[0]!;
    expect(mine).not.toHaveProperty('staff_phone_ok');
  });

  it('/me lists the signed-out branch with signed_out true and both names; signed_out is false without a marker', async () => {
    const a = await seedBranch();
    const b = await seedBranchIn(a.orgId);
    await owner`update app.branches set name_en = 'Branch B' where id = ${b.branchId}`;
    const manager = await seedStaffActor(a, 'manager', { write: true });
    const person = await seedStaffActor(a, 'trainer');
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${person.staffId!}, 'trainer', true, false)`;
    const token = await tokenFor(person);
    const names = new Map(
      (await owner`select id, name_he, name_en from app.branches where id in (${a.branchId}, ${b.branchId})`).map((r) => [r['id'], r]),
    );
    const before = ((await me(token))['branches'] as Record<string, unknown>[]);
    expect(before).toHaveLength(2);
    for (const e of before) expect(e['signed_out']).toBe(false);

    const res = await app.request(`/api/v1/branches/${a.branchId}/staff/${person.staffId!}/sessions/revoke`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await tokenFor(manager)}`,
        'x-acting-role': 'manager',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ reason: 'x' }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = ((await me(token))['branches'] as Record<string, unknown>[]);
    const here = after.find((e) => e['branch_id'] === a.branchId)!;
    const there = after.find((e) => e['branch_id'] === b.branchId)!;
    expect(here['signed_out']).toBe(true);
    expect(here['staff_roles']).toEqual(['trainer']);
    expect(there['signed_out']).toBe(false);
    expect(here['branch_name_he']).toBe(names.get(a.branchId)!['name_he']);
    expect(here['branch_name_en']).toBeUndefined();
    expect(there['branch_name_he']).toBe(names.get(b.branchId)!['name_he']);
    expect(there['branch_name_en']).toBe('Branch B');
  });

  it('role_permissions has one entry per live grant and equals ROLE_PERMISSIONS[role] (plan 30)', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'vice_manager', { write: true });
    for (const role of ['fitness_manager', 'trainer', 'receptionist']) {
      await owner`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        values (${b.orgId}, ${b.branchId}, ${s.staffId ?? null}, ${role}, true, false)`;
    }
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write, revoked_at)
      values (${b.orgId}, ${b.branchId}, ${s.staffId ?? null}, 'consultant', true, false, now())`;
    const rows = (await me(await actorToken(s)))['branches'] as { staff_roles: string[]; role_permissions: { role: string; permissions: string[] }[] }[];
    expect(rows).toHaveLength(1);
    const entry = rows[0]!;
    expect(entry.role_permissions.map((r) => r.role).sort()).toEqual([...entry.staff_roles].sort());
    expect(entry.role_permissions.map((r) => r.role).sort()).toEqual(['fitness_manager', 'receptionist', 'trainer', 'vice_manager']);
    for (const r of entry.role_permissions) {
      expect(STAFF_ROLES as readonly string[]).toContain(r.role);
      expect([...r.permissions].sort()).toEqual([...ROLE_PERMISSIONS[r.role as (typeof STAFF_ROLES)[number]]].sort());
    }
  });

  it('cards.manage is listed for a vice manager and not for a receptionist (plan 37b)', async () => {
    const b = await seedBranch();
    const vice = await seedStaffActor(b, 'vice_manager', { write: true });
    const rec = await seedStaffActor(b, 'receptionist', { write: true });
    const perms = async (a: Awaited<ReturnType<typeof seedStaffActor>>): Promise<string[]> => {
      const rows = (await me(await actorToken(a)))['branches'] as { role_permissions: { permissions: string[] }[] }[];
      return rows.flatMap((r) => r.role_permissions.flatMap((p) => p.permissions));
    };
    expect(await perms(vice)).toContain('cards.manage');
    expect(await perms(rec)).not.toContain('cards.manage');
  });

  it('GET /me carries no removed field', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true });
    const data = await me(await actorToken(s));
    for (const name of ['phone_verification_required', 'desk_verification', 'staff_step_up_required']) {
      expect(data, name).not.toHaveProperty(name);
    }
    for (const row of data['branches'] as Record<string, unknown>[]) expect(row).not.toHaveProperty('staff_step_up_required');
  });

  it('omits revoked grants and disabled staff', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId ?? null}`;
    expect((await me(await actorToken(s)))['branches']).toEqual([]);
    const t = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_members set state = 'disabled' where id = ${t.staffId ?? null}`;
    expect((await me(await actorToken(t)))['branches']).toEqual([]);
  });

  it('a member and staff in one branch share one entry', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const staffId = randomUUID();
    await owner`
      insert into app.staff_members (id, organization_id, account_id, display_name, state)
      values (${staffId}, ${b.orgId}, ${m.accountId}, 'both', 'active')`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'receptionist', true, false)`;
    const rows = (await me(await actorToken(m)))['branches'] as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      admission: 'admitted',
      member_id: m.memberId,
      staff_roles: ['receptionist'],
    });
  });

  it('never exposes the organization, other accounts or registry contents', async () => {
    const b = await seedBranch();
    const other = await seedBranch();
    const mine = await seedMemberActor(b);
    const theirs = await seedMemberActor(b);
    const elsewhere = await seedMemberActor(other);
    const listed = await seedMember(b, { phone: randomPhone() });
    await registerPhone(b, listed.memberId);
    const body = await me(await actorToken(mine));
    // The caller's own verified number is the one phone /me returns (D197); nothing else may carry one.
    const { verified_phone_e164: own, ...rest } = body;
    expect(own).toEqual(expect.stringMatching(/^\+\d{8,15}$/));
    const text = JSON.stringify(rest);
    for (const secret of [
      b.orgId,
      other.orgId,
      other.branchId,
      theirs.accountId,
      theirs.memberId,
      elsewhere.memberId,
      listed.memberId,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/organization|org_id|registry|phone_e164|972500/i);
  });

  it('is allowed while the account is recovery-locked', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    await owner`update app.app_accounts set access_state = 'recovery_locked' where id = ${m.accountId}`;
    const data = await me(await actorToken(m));
    expect((data['branches'] as unknown[]).length).toBe(1);
  });
});

describe('PATCH /me/preferences', () => {
  it('updates language and returns the new version', async () => {
    const u = await newUser();
    const res = await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1 });
    expect(res.status).toBe(200);
    const data = ((await res.json()) as Envelope).data ?? {};
    expect(data).toMatchObject({ language: 'en', version: 2 });
    expect(typeof data['updated_at']).toBe('string');
    const [row] = await owner`select preferred_language, version::int as v from app.app_accounts where id = ${u.userId}`;
    expect(row).toMatchObject({ preferred_language: 'en', v: 2 });
  });

  it('form_of_address is 400 INVALID_REQUEST (D464), alone or with language, and nothing changes', async () => {
    const u = await newUser();
    for (const body of [
      { form_of_address: 'masculine', expected_version: 1 },
      { language: 'en', form_of_address: 'masculine', expected_version: 1 },
    ]) {
      const p = await expectProblem(await call('PATCH', '/me/preferences', u.token, body), 400, 'INVALID_REQUEST');
      expect(p.field_errors?.map((e) => e.field)).toContain('form_of_address');
    }
    const [row] = await owner`select preferred_language as l, version::int as v from app.app_accounts where id = ${u.userId}`;
    expect(row).toMatchObject({ l: 'he', v: 1 });
  });

  it('changes only the fields given', async () => {
    const u = await newUser();
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${u.userId}`;
    const res = await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 2 });
    expect(((await res.json()) as Envelope).data).toMatchObject({ language: 'en', form_of_address: 'feminine', version: 3 });
  });

  it('stale version → 409 VERSION_CONFLICT with current_version', async () => {
    const u = await newUser();
    await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1 });
    const p = await expectProblem(
      await call('PATCH', '/me/preferences', u.token, { language: 'he', expected_version: 1 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(p.current_version).toBe(2);
    const [row] = await owner`select preferred_language as l from app.app_accounts where id = ${u.userId}`;
    expect(row?.['l']).toBe('en');
  });

  it('unknown field → 400 INVALID_REQUEST with field_errors, and nothing changes', async () => {
    const u = await newUser();
    for (const extra of ['phone_verified_at', 'security_epoch', 'account_id', 'access_state']) {
      const p = await expectProblem(
        await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1, [extra]: 'x' }),
        400,
        'INVALID_REQUEST',
      );
      expect(p.field_errors?.map((e) => e.field)).toContain(extra);
    }
    const [row] = await owner`select preferred_language as l, version::int as v from app.app_accounts where id = ${u.userId}`;
    expect(row).toMatchObject({ l: 'he', v: 1 });
  });

  it('rejects bad values, a missing version and an empty change', async () => {
    const u = await newUser();
    const bad = await expectProblem(
      await call('PATCH', '/me/preferences', u.token, { language: 'fr', expected_version: 1 }),
      400,
      'INVALID_REQUEST',
    );
    expect(bad.field_errors?.map((e) => e.field)).toContain('language');
    await expectProblem(await call('PATCH', '/me/preferences', u.token, { form_of_address: 'x', expected_version: 1 }), 400, 'INVALID_REQUEST');
    await expectProblem(await call('PATCH', '/me/preferences', u.token, { language: 'en' }), 400, 'INVALID_REQUEST');
    await expectProblem(await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: '1' }), 400, 'INVALID_REQUEST');
    await expectProblem(await call('PATCH', '/me/preferences', u.token, { expected_version: 1 }), 400, 'INVALID_REQUEST');
    await expectProblem(await call('PATCH', '/me/preferences', u.token, '[]'), 400, 'INVALID_REQUEST');
  });

  it('needs an Idempotency-Key; the same key replays without a second increment', async () => {
    const u = await newUser();
    await expectProblem(
      await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1 }, null),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const key = randomUUID();
    const first = await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1 }, key);
    const replay = await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1 }, key);
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as Envelope).data).toEqual(((await first.json()) as Envelope).data);
    const [row] = await owner`select version::int as v from app.app_accounts where id = ${u.userId}`;
    expect(row?.['v']).toBe(2);
  });

  it('two writers with the same expected version: one wins, one gets VERSION_CONFLICT', async () => {
    const u = await newUser();
    const [a, b] = await Promise.all([
      call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1 }),
      call('PATCH', '/me/preferences', u.token, { language: 'he', expected_version: 1 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const [row] = await owner`select version::int as v from app.app_accounts where id = ${u.userId}`;
    expect(row?.['v']).toBe(2);
  });

  it("only ever touches the caller's own account", async () => {
    const a = await newUser();
    const b = await newUser();
    await call('PATCH', '/me/preferences', a.token, { language: 'en', expected_version: 1 });
    const [row] = await owner`select preferred_language as l, version::int as v from app.app_accounts where id = ${b.userId}`;
    expect(row).toMatchObject({ l: 'he', v: 1 });
  });
});

describe('PUT /me/signup-profile', () => {
  it('is gone (D464): 404', async () => {
    const u = await newUser();
    const res = await call('PUT', '/me/signup-profile', u.token, { form_of_address: 'prefer_not_to_say', expected_version: 1 });
    expect(res.status).toBe(404);
  });
});

describe('POST /auth/signout', () => {
  async function sessionState(sessionId: string) {
    const [s] = await owner`select state from app.session_access where id = ${sessionId}`;
    const [a] = await owner`select count(*)::int as n from auth.sessions where id = ${sessionId}`;
    return { state: s?.['state'] as string | undefined, authRows: a?.['n'] as number };
  }
  async function device(accountId: string, installationId: string): Promise<string> {
    const id = randomUUID();
    await owner`
      insert into app.device_push_tokens
        (id, account_id, installation_id, platform, transport, token_ciphertext, token_fingerprint, permission_state)
      values (${id}, ${accountId}, ${installationId}, 'ios', 'expo', ${Buffer.from('c')}, ${Buffer.from(id)}, 'granted')`;
    return id;
  }
  async function deviceState(id: string) {
    const [r] = await owner`select state, revoked_at is not null as revoked from app.device_push_tokens where id = ${id}`;
    return r as unknown as { state: string; revoked: boolean };
  }

  it('signout then any request → 401 SESSION_REVOKED', async () => {
    const u = await newUser();
    await me(u.token);
    const res = await call('POST', '/auth/signout', u.token, {});
    expect(res.status).toBe(200);
    expect(((await res.json()) as Envelope).data).toEqual({ signed_out: true, device_binding_revoked: false });
    await expectProblem(await call('GET', '/me', u.token), 401, 'SESSION_REVOKED');
    await expectProblem(await call('PATCH', '/me/preferences', u.token, { language: 'en', expected_version: 1 }), 401, 'SESSION_REVOKED');
    await expectProblem(await call('POST', '/auth/signout', u.token, {}), 401, 'SESSION_REVOKED');
  });

  it('revokes the session_access row and deletes the auth.sessions row, and only that session', async () => {
    const u = await newUser();
    const other = await seedSession(u.userId);
    await me(u.token);
    expect(await sessionState(u.sessionId)).toEqual({ state: 'valid', authRows: 1 });
    await call('POST', '/auth/signout', u.token, {});
    expect(await sessionState(u.sessionId)).toEqual({ state: 'revoked', authRows: 0 });
    expect(await sessionState(other)).toEqual({ state: 'valid', authRows: 1 });
  });

  it('records the operation as succeeded in the same transaction', async () => {
    const u = await newUser();
    const key = randomUUID();
    await call('POST', '/auth/signout', u.token, {}, key);
    const [op] = await owner`select state, http_status from app.api_operations where account_id = ${u.userId} and idempotency_key = ${key}`;
    expect(op).toMatchObject({ state: 'succeeded', http_status: 200 });
  });

  it('a key used on one session does not sign out another session of the account', async () => {
    const u = await newUser();
    const secondSession = await seedSession(u.userId);
    const second = await tokenFor({ accountId: u.userId, sessionId: secondSession, role: 'account' });
    const key = randomUUID();
    await call('POST', '/auth/signout', u.token, {}, key);
    const res = await call('POST', '/auth/signout', second, {}, key);
    expect(res.status).toBe(200);
    expect(await sessionState(secondSession)).toEqual({ state: 'revoked', authRows: 0 });
  });

  it('revokes the device binding of the named installation for this account only', async () => {
    const u = await newUser();
    const other = await newUser();
    const installation = randomUUID();
    const mine = await device(u.userId, installation);
    const theirs = await device(other.userId, installation);
    const unrelated = await device(u.userId, randomUUID());
    const res = await call('POST', '/auth/signout', u.token, { installation_id: installation });
    expect(((await res.json()) as Envelope).data).toEqual({ signed_out: true, device_binding_revoked: true });
    expect(await deviceState(mine)).toEqual({ state: 'revoked', revoked: true });
    expect(await deviceState(theirs)).toEqual({ state: 'active', revoked: false });
    expect(await deviceState(unrelated)).toEqual({ state: 'active', revoked: false });
  });

  it('works for a staff member whose access to the branch is off (D499): the session ends and the device token goes inactive', async () => {
    const b = await seedBranch();
    const staff = await seedStaffActor(b, 'trainer', { write: true });
    await owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
                values (${b.orgId}, ${b.branchId}, ${staff.staffId!})`;
    const token = await tokenFor(staff);
    // the acting-role fence refuses the off person in the branch, but /me and the sign-out are account-level
    expect((await me(token))['branches']).toEqual([expect.objectContaining({ branch_id: b.branchId, staff_access_off: true })]);
    const installation = randomUUID();
    const mine = await device(staff.accountId, installation);
    const res = await call('POST', '/auth/signout', token, { installation_id: installation });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as Envelope).data).toEqual({ signed_out: true, device_binding_revoked: true });
    expect(await deviceState(mine)).toEqual({ state: 'revoked', revoked: true });
    expect(await sessionState(staff.sessionId)).toEqual({ state: 'revoked', authRows: 0 });
    await expectProblem(await call('GET', '/me', token), 401, 'SESSION_REVOKED');
  });

  it('an installation the account does not own revokes nothing', async () => {
    const u = await newUser();
    const other = await newUser();
    const installation = randomUUID();
    const theirs = await device(other.userId, installation);
    const res = await call('POST', '/auth/signout', u.token, { installation_id: installation });
    expect(((await res.json()) as Envelope).data).toEqual({ signed_out: true, device_binding_revoked: false });
    expect(await deviceState(theirs)).toEqual({ state: 'active', revoked: false });
  });

  it('rejects unknown fields and a malformed installation_id without signing out', async () => {
    const u = await newUser();
    await me(u.token);
    const p = await expectProblem(
      await call('POST', '/auth/signout', u.token, { installation_id: randomUUID(), account_id: randomUUID() }),
      400,
      'INVALID_REQUEST',
    );
    expect(p.field_errors?.map((e) => e.field)).toContain('account_id');
    await expectProblem(await call('POST', '/auth/signout', u.token, { installation_id: 'nope' }), 400, 'INVALID_REQUEST');
    expect(await sessionState(u.sessionId)).toEqual({ state: 'valid', authRows: 1 });
  });

  it('accepts an empty body, needs a key and a token', async () => {
    const u = await newUser();
    await expectProblem(await call('POST', '/auth/signout', u.token, {}, null), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    await expectProblem(await call('POST', '/auth/signout', null, {}), 401, 'UNAUTHENTICATED');
    const res = await app.request('/api/v1/auth/signout', {
      method: 'POST',
      headers: { authorization: `Bearer ${u.token}`, 'idempotency-key': randomUUID() },
    });
    expect(res.status).toBe(200);
  });

  it('works for an account whose session_access row already exists (never registered through /me)', async () => {
    const accountId = await seedAccount();
    const sessionId = await seedSession(accountId);
    const token = await tokenFor({ accountId, sessionId, role: 'account' });
    await call('POST', '/auth/signout', token, {});
    await expectProblem(await call('GET', '/me', token), 401, 'SESSION_REVOKED');
  });
});
