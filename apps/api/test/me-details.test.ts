import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedMemberActor,
  seedStaffActor,
  seedVerifiedActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { API_DATABASE_URL, newUser, testApp, tokenFor } from './support/harness.js';

// First-sign-in details (D464, D467): GET /me carries `details`, PUT /me/details is the form, PATCH /me/details is Settings.

let h = testApp();
beforeEach(() => {
  // A dedicated pool per test, so the concurrent requests of one test really use separate connections.
  h = testApp({ db: createDb(API_DATABASE_URL, { max: 8 }) });
});
afterEach(async () => {
  await h.db.$client.end({ timeout: 2 });
});
afterAll(async () => {
  await h.db.$client.end({ timeout: 1 }).catch(() => undefined);
});

interface Problem {
  code?: string;
  current_version?: number;
  field_errors?: { field: string; message: string }[];
}
interface Envelope<T = Record<string, unknown>> {
  data?: T;
}

function call(
  method: string,
  path: string,
  token: string,
  body?: unknown,
  key: string | null = randomUUID(),
  app: ReturnType<typeof testApp>['app'] = h.app,
) {
  const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  if (key !== null && method !== 'GET') headers['idempotency-key'] = key;
  return app.request(`/api/v1${path}`, {
    method,
    headers,
    ...(body === undefined || method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });
}
async function expectProblem(res: Response, status: number, code: string): Promise<Problem> {
  expect(res.status).toBe(status);
  const p = (await res.json()) as Problem;
  expect(p.code).toBe(code);
  return p;
}
async function me(token: string): Promise<Record<string, unknown>> {
  const res = await call('GET', '/me', token);
  expect(res.status).toBe(200);
  return ((await res.json()) as Envelope).data ?? {};
}
async function versionOf(token: string): Promise<number> {
  return (await me(token))['account_version'] as number;
}

const memberForm = (version: number, over: Record<string, unknown> = {}) => ({
  name_he: null,
  name_en: 'Dana Levi',
  gender: 'female',
  birth_date: '1990-05-17',
  email: null,
  home_address: null,
  expected_version: version,
  ...over,
});
const staffForm = (version: number, over: Record<string, unknown> = {}) => ({
  name_he: 'דנה לוי',
  name_en: 'Dana Levi',
  gender: 'female',
  birth_date: '1990-05-17',
  email: 'dana@example.invalid',
  home_address: 'Dizengoff 1, Tel Aviv',
  expected_version: version,
  ...over,
});

describe('GET /me details', () => {
  it('a fresh member account needs the form', async () => {
    const m = await seedMemberActor(await seedBranch());
    const data = await me(await tokenFor(m));
    expect(data['profile_completion_required']).toBe(true);
    expect(data['details']).toMatchObject({ kind: 'member', gender: null, birth_date: null, home_address: null });
    expect((data['details'] as { missing: string[] }).missing).toEqual(['gender', 'birth_date']);
  });

  it('after PUT /me/details it does not', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token)));
    expect(res.status).toBe(200);
    const data = await me(token);
    expect(data['profile_completion_required']).toBe(false);
    expect(data['details']).toMatchObject({ kind: 'member', gender: 'female', birth_date: '1990-05-17', missing: [] });
  });

  it('once the form is confirmed and complete, a second PUT is 403 FORBIDDEN and changes nothing (D467)', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    expect((await call('PUT', '/me/details', token, memberForm(await versionOf(token)))).status).toBe(200);
    // names, gender and birth date now belong to staff with permission: the person's own form no longer writes them
    const again = memberForm(await versionOf(token), { name_en: 'Someone Else', gender: 'male', birth_date: '1980-01-01' });
    await expectProblem(await call('PUT', '/me/details', token, again), 403, 'FORBIDDEN');
    expect((await me(token))['details']).toMatchObject({ name_en: 'Dana Levi', gender: 'female', birth_date: '1990-05-17' });
  });

  it('a confirmed person who lacks a required detail meets the form again and may send it', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    expect((await call('PUT', '/me/details', token, memberForm(await versionOf(token)))).status).toBe(200);
    await owner`update app.customers c set birth_date = null
                  from app.member_records r where r.id = ${m.memberId} and c.id = r.customer_id`;
    expect((await me(token))['profile_completion_required']).toBe(true);
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token), { birth_date: '1991-06-18' }));
    expect(res.status).toBe(200);
    expect((await me(token))['details']).toMatchObject({ birth_date: '1991-06-18', missing: [] });
  });

  it('GET /me lists no locked field on a first form, and the filled name, gender and birth date fields once confirmed', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    expect(((await me(token))['details'] as { locked: string[] }).locked).toEqual([]);
    const put = await call('PUT', '/me/details', token, memberForm(await versionOf(token)));
    expect(put.status).toBe(200);
    // the result of the PUT carries it too
    expect(((await put.json()) as Envelope<{ details: { locked: string[] } }>).data?.details.locked).toEqual([
      'name_en',
      'gender',
      'birth_date',
    ]);
    expect(((await me(token))['details'] as { locked: string[] }).locked).toEqual(['name_en', 'gender', 'birth_date']);
    // staff clear the gender: the empty field opens, the others stay locked
    await owner`update app.customers c set gender = null
                  from app.member_records r where r.id = ${m.memberId} and c.id = r.customer_id`;
    expect(((await me(token))['details'] as { locked: string[] }).locked).toEqual(['name_en', 'birth_date']);
  });

  it('a reopened form that changes a locked field is 403 FORBIDDEN and writes nothing', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    expect((await call('PUT', '/me/details', token, memberForm(await versionOf(token)))).status).toBe(200);
    await owner`update app.customers c set birth_date = null
                  from app.member_records r where r.id = ${m.memberId} and c.id = r.customer_id`;
    const v = await versionOf(token);
    for (const over of [{ name_en: 'Someone Else' }, { gender: 'male' }, { name_en: null }]) {
      await expectProblem(
        await call('PUT', '/me/details', token, memberForm(v, { birth_date: '1991-06-18', ...over })),
        403,
        'FORBIDDEN',
      );
    }
    expect(await versionOf(token)).toBe(v);
    expect((await me(token))['details']).toMatchObject({ name_en: 'Dana Levi', gender: 'female', birth_date: null });
  });

  it('a reopened form fills the empty field and may change the email', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    expect((await call('PUT', '/me/details', token, staffForm(await versionOf(token)))).status).toBe(200);
    await owner`update app.staff_members set birth_date = null, gender = null where id = ${s.staffId ?? null}`;
    const res = await call(
      'PUT',
      '/me/details',
      token,
      staffForm(await versionOf(token), { gender: 'male', birth_date: '1985-02-03', email: 'new@example.invalid', home_address: 'Allenby 5, Tel Aviv' }),
    );
    expect(res.status).toBe(200);
    const [row] = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, email, home_address
        from app.staff_members where id = ${s.staffId ?? null}`;
    expect({ ...row }).toEqual({
      name_he: 'דנה לוי',
      name_en: 'Dana Levi',
      gender: 'male',
      birth_date: '1985-02-03',
      email: 'new@example.invalid',
      home_address: 'Allenby 5, Tel Aviv',
    });
    expect((await me(token))['details']).toMatchObject({ locked: ['name_he', 'name_en', 'gender', 'birth_date'], missing: [] });
  });

  it('a first form may replace a name staff typed at registration', async () => {
    const m = await seedMemberActor(await seedBranch());
    await owner`update app.customers c set name_he = null, name_en = 'Typed By Desk'
                  from app.member_records r where r.id = ${m.memberId} and c.id = r.customer_id`;
    const token = await tokenFor(m);
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token), { name_en: 'Dana Levi' }));
    expect(res.status).toBe(200);
    expect((await me(token))['details']).toMatchObject({ name_en: 'Dana Levi' });
  });

  it('a locked stored name that fails the letter rule does not block the reopened form', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    expect((await call('PUT', '/me/details', token, memberForm(await versionOf(token)))).status).toBe(200);
    await owner`update app.customers c set name_he = 'Dana Levi', birth_date = null
                  from app.member_records r where r.id = ${m.memberId} and c.id = r.customer_id`;
    const res = await call(
      'PUT',
      '/me/details',
      token,
      memberForm(await versionOf(token), { name_he: 'Dana Levi', birth_date: '1991-06-18' }),
    );
    expect(res.status).toBe(200);
    expect((await me(token))['details']).toMatchObject({ name_he: 'Dana Levi', name_en: 'Dana Levi', birth_date: '1991-06-18' });
  });

  it('an account with form_of_address but no gender needs the form (D464 ruling)', async () => {
    const m = await seedMemberActor(await seedBranch());
    await owner`update app.app_accounts set form_of_address = 'feminine' where id = ${m.accountId}`;
    const data = await me(await tokenFor(m));
    expect(data['form_of_address']).toBe('feminine');
    expect(data['profile_completion_required']).toBe(true);
  });

  it('a pending account has details null and no form', async () => {
    const u = await seedVerifiedActor();
    const data = await me(await tokenFor(u));
    expect(data['details']).toBeNull();
    expect(data['profile_completion_required']).toBe(false);
    expect(data).not.toHaveProperty('form_of_address');
  });

  it('a staff account lists every missing field', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const details = (await me(await tokenFor(s)))['details'] as { kind: string; missing: string[] };
    expect(details.kind).toBe('staff');
    expect(details.missing).toEqual(expect.arrayContaining(['gender', 'birth_date', 'email', 'home_address']));
  });
});

describe('PUT /me/details', () => {
  it('a member PUT with only name_en, gender and birth_date succeeds', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token)));
    expect(res.status).toBe(200);
    const data = ((await res.json()) as Envelope<{ account_version: number; details: Record<string, unknown> }>).data;
    expect(data?.account_version).toEqual(expect.any(Number));
    expect(data?.details).toMatchObject({
      kind: 'member',
      name_he: null,
      name_en: 'Dana Levi',
      gender: 'female',
      birth_date: '1990-05-17',
      email: null,
      home_address: null,
      missing: [],
    });
  });

  it('a staff PUT with every field succeeds and stores the home address', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    const res = await call('PUT', '/me/details', token, staffForm(await versionOf(token)));
    expect(res.status).toBe(200);
    const [row] = await owner`select home_address, email, gender from app.staff_members where id = ${s.staffId ?? null}`;
    expect(row).toMatchObject({ home_address: 'Dizengoff 1, Tel Aviv', email: 'dana@example.invalid', gender: 'female' });
    expect((await me(token))['profile_completion_required']).toBe(false);
  });

  it('a staff PUT without home_address is 400 DETAILS_INCOMPLETE', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    await expectProblem(
      await call('PUT', '/me/details', token, staffForm(await versionOf(token), { home_address: null })),
      400,
      'DETAILS_INCOMPLETE',
    );
    await expectProblem(
      await call('PUT', '/me/details', token, staffForm(await versionOf(token), { name_he: null })),
      400,
      'DETAILS_INCOMPLETE',
    );
  });

  it('a member with no name at all is DETAILS_INCOMPLETE, before any format check', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    await expectProblem(
      await call('PUT', '/me/details', token, memberForm(await versionOf(token), { name_en: null, birth_date: '2999-01-01' })),
      400,
      'DETAILS_INCOMPLETE',
    );
  });

  it('a future birth_date is 400 DETAILS_INVALID (today from the injected clock, Asia/Jerusalem)', async () => {
    // 2026-03-10 22:30 UTC is already 2026-03-11 00:30 in Jerusalem (UTC+2 in winter).
    const clocked = testApp({ now: () => new Date('2026-03-10T22:30:00Z'), db: h.db });
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    await expectProblem(
      await call('PUT', '/me/details', token, memberForm(v, { birth_date: '2026-03-12' }), undefined, clocked.app),
      400,
      'DETAILS_INVALID',
    );
    const ok = await call('PUT', '/me/details', token, memberForm(v, { birth_date: '2026-03-11' }), undefined, clocked.app);
    expect(ok.status).toBe(200);
  });

  it('a bad birth date, email or address is 400 DETAILS_INVALID', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    const v = await versionOf(token);
    for (const over of [
      { birth_date: '1899-12-31' },
      { birth_date: '1990-02-30' },
      { email: 'not-an-email' },
      { home_address: 'x' },
    ]) {
      await expectProblem(await call('PUT', '/me/details', token, staffForm(v, over)), 400, 'DETAILS_INVALID');
    }
  });

  it('a member sending a home_address is 400 DETAILS_INVALID', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    await expectProblem(
      await call('PUT', '/me/details', token, memberForm(await versionOf(token), { home_address: 'Dizengoff 1, Tel Aviv' })),
      400,
      'DETAILS_INVALID',
    );
  });

  it('a Latin name in name_he is NAME_INVALID', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    await expectProblem(
      await call('PUT', '/me/details', token, memberForm(await versionOf(token), { name_he: 'Dana Levi' })),
      400,
      'NAME_INVALID',
    );
  });

  it('the PUT sets the account form from gender', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    await call('PUT', '/me/details', token, memberForm(await versionOf(token), { gender: 'female' }));
    expect((await me(token))['form_of_address']).toBe('feminine');
  });

  it('unknown or missing keys are INVALID_REQUEST', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    const extra = await expectProblem(
      await call('PUT', '/me/details', token, memberForm(v, { form_of_address: 'feminine' })),
      400,
      'INVALID_REQUEST',
    );
    expect(extra.field_errors?.map((e) => e.field)).toContain('form_of_address');
    await expectProblem(await call('PUT', '/me/details', token, memberForm(v, { gender: 'x' })), 400, 'INVALID_REQUEST');
    await expectProblem(await call('PUT', '/me/details', token, { expected_version: v }), 400, 'INVALID_REQUEST');
  });

  it('needs an Idempotency-Key; the same key replays the same body without a second increment', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    await expectProblem(await call('PUT', '/me/details', token, memberForm(v), null), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    const key = randomUUID();
    const first = await call('PUT', '/me/details', token, memberForm(v), key);
    const replay = await call('PUT', '/me/details', token, memberForm(v), key);
    expect(replay.status).toBe(200);
    const firstData = ((await first.json()) as Envelope<{ account_version: number }>).data;
    expect(((await replay.json()) as Envelope).data).toEqual(firstData);
    expect(await versionOf(token)).toBe(firstData?.account_version);
  });

  it('a stale expected_version is 409 VERSION_CONFLICT with current_version', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    const p = await expectProblem(await call('PUT', '/me/details', token, memberForm(v + 5)), 409, 'VERSION_CONFLICT');
    expect(p.current_version).toBe(v);
  });

  it('two concurrent PUT /me/details with the same expected_version: one 200, one 409 VERSION_CONFLICT', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    const [a, b] = await Promise.all([
      call('PUT', '/me/details', token, memberForm(v, { name_en: 'Dana Levi' })),
      call('PUT', '/me/details', token, memberForm(v, { name_en: 'Dana Cohen' })),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(((await loser.json()) as Problem).code).toBe('VERSION_CONFLICT');
    expect(await versionOf(token)).toBeGreaterThan(v);
  });

  it("a member's PUT does not touch another account's customer", async () => {
    const branch = await seedBranch();
    const mine = await seedMemberActor(branch);
    const sameBranch = await seedMemberActor(branch);
    const otherOrg = await seedMemberActor(await seedBranch());
    const read = async (a: Actor & { memberId: string }) => {
      const [r] = await owner`
        select c.name_he, c.name_en, c.gender, c.birth_date::text as birth_date, c.email
          from app.member_records m join app.customers c on c.organization_id = m.organization_id and c.id = m.customer_id
         where m.id = ${a.memberId}`;
      return r;
    };
    const before = [await read(sameBranch), await read(otherOrg)];
    const token = await tokenFor(mine);
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token), { email: 'dana@example.invalid' }));
    expect(res.status).toBe(200);
    expect([await read(sameBranch), await read(otherOrg)]).toEqual(before);
    expect(await read(mine)).toMatchObject({ name_en: 'Dana Levi', gender: 'female', email: 'dana@example.invalid' });
  });

  it('every account route needs a token', async () => {
    const res = await h.app.request('/api/v1/me/details', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
  });

  it('an account with no person is 404 NOT_FOUND', async () => {
    const u = await newUser();
    await expectProblem(await call('PUT', '/me/details', u.token, memberForm(1)), 404, 'NOT_FOUND');
  });

  it('signup-profile still works until Task 12b', async () => {
    const u = await newUser();
    const res = await call('PUT', '/me/signup-profile', u.token, { form_of_address: 'prefer_not_to_say', expected_version: 1 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Envelope).data).toMatchObject({ form_of_address: 'prefer_not_to_say', version: 2 });
  });
});

describe('PATCH /me/details', () => {
  it('changes a member email; a member sending home_address is 400 DETAILS_INVALID', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    const res = await call('PATCH', '/me/details', token, { email: 'new@example.invalid', expected_version: v });
    expect(res.status).toBe(200);
    const data = ((await res.json()) as Envelope<{ account_version: number; details: Record<string, unknown> }>).data;
    expect(data?.details['email']).toBe('new@example.invalid');
    expect(data?.account_version).toBeGreaterThan(v);
    const v2 = await versionOf(token);
    await expectProblem(
      await call('PATCH', '/me/details', token, { home_address: 'Dizengoff 1, Tel Aviv', expected_version: v2 }),
      400,
      'DETAILS_INVALID',
    );
    // A member may clear the email.
    const cleared = await call('PATCH', '/me/details', token, { email: null, expected_version: v2 });
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as Envelope<{ details: { email: unknown } }>).data?.details.email).toBeNull();
  });

  it('a staff member changes the home address; clearing the email is 400 DETAILS_INCOMPLETE', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    await call('PUT', '/me/details', token, staffForm(await versionOf(token)));
    const ok = await call('PATCH', '/me/details', token, { home_address: 'Allenby 5, Tel Aviv', expected_version: await versionOf(token) });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Envelope<{ details: { home_address: unknown } }>).data?.details.home_address).toBe('Allenby 5, Tel Aviv');
    await expectProblem(
      await call('PATCH', '/me/details', token, { email: null, expected_version: await versionOf(token) }),
      400,
      'DETAILS_INCOMPLETE',
    );
    await expectProblem(
      await call('PATCH', '/me/details', token, { email: 'bad', expected_version: await versionOf(token) }),
      400,
      'DETAILS_INVALID',
    );
    const [row] = await owner`select email, home_address from app.staff_members where id = ${s.staffId ?? null}`;
    expect(row).toMatchObject({ email: 'dana@example.invalid', home_address: 'Allenby 5, Tel Aviv' });
  });

  it('names in the PATCH body are INVALID_REQUEST; so is an empty change', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    for (const extra of ['name_he', 'name_en', 'gender', 'birth_date']) {
      const p = await expectProblem(
        await call('PATCH', '/me/details', token, { email: 'a@example.invalid', [extra]: 'x', expected_version: v }),
        400,
        'INVALID_REQUEST',
      );
      expect(p.field_errors?.map((e) => e.field)).toContain(extra);
    }
    await expectProblem(await call('PATCH', '/me/details', token, { expected_version: v }), 400, 'INVALID_REQUEST');
  });

  it('a stale expected_version is 409 VERSION_CONFLICT', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const v = await versionOf(token);
    const p = await expectProblem(
      await call('PATCH', '/me/details', token, { email: 'a@example.invalid', expected_version: v + 3 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(p.current_version).toBe(v);
  });
});
