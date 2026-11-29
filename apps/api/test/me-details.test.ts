import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedLegacyStreet,
  seedMedia,
  seedMemberActor,
  seedStaffActor,
  seedStaffCardPhoto,
  seedVerifiedActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { pngBytes } from '../../../tests/integration/db/support/image-bytes.js';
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
async function addressRow(staffId: string | undefined) {
  const [row] = await owner`select home_country, home_city_code, home_street, home_house_number
                              from app.staff_members where id = ${staffId ?? null}`;
  return { ...row };
}
async function versionOf(token: string): Promise<number> {
  return (await me(token))['account_version'] as number;
}
/** An unconfirmed trainer with a write grant whose card already holds a photo (D505), so the form needs none. */
async function trainerWithPhoto(): Promise<Actor> {
  const b = await seedBranch();
  const s = await seedStaffActor(b, 'trainer', { write: true });
  await seedStaffCardPhoto(b, s.staffId!);
  return s;
}
/** A PATCH of a staff card as `actor` acting as `role`: a fresh upload of `actor`'s account is its photo. */
async function savePhoto(b: Branch, actor: Actor, role: string, staffId: string, extra: Record<string, unknown> = {}) {
  const media = await seedMedia(b, 'staff_photo', { state: 'pending', uploadedBy: actor.accountId, bytes: 3000, contentType: 'image/png' });
  h.store.put(media.objectPath, pngBytes(), 'image/png');
  const res = await h.app.request(`/api/v1/branches/${b.branchId}/staff/${staffId}/card`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ photo_media_id: media.id, expected_version: 0, ...extra }),
  });
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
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
  home_address: { city_code: 5000, street: 'דיזנגוף', house_number: '1' } as Record<string, unknown> | null,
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
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    expect((await call('PUT', '/me/details', token, staffForm(await versionOf(token)))).status).toBe(200);
    await owner`update app.staff_members set birth_date = null, gender = null where id = ${s.staffId ?? null}`;
    const res = await call(
      'PUT',
      '/me/details',
      token,
      staffForm(await versionOf(token), { gender: 'male', birth_date: '1985-02-03', email: 'new@example.invalid', home_address: { city_code: 3000, street: 'אלנבי', house_number: '5' } }),
    );
    expect(res.status).toBe(200);
    const [row] = await owner`
      select name_he, name_en, gender, birth_date::text as birth_date, email, home_country, home_city_code, home_street,
             home_house_number
        from app.staff_members where id = ${s.staffId ?? null}`;
    expect({ ...row }).toEqual({
      name_he: 'דנה לוי',
      name_en: 'Dana Levi',
      gender: 'male',
      birth_date: '1985-02-03',
      email: 'new@example.invalid',
      home_country: 'IL',
      home_city_code: 3000,
      home_street: 'אלנבי',
      home_house_number: '5',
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
    expect(details.missing).toEqual(expect.arrayContaining(['gender', 'birth_date', 'email']));
    expect(details.missing).not.toContain('home_address');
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
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    const res = await call('PUT', '/me/details', token, staffForm(await versionOf(token)));
    expect(res.status).toBe(200);
    expect(await addressRow(s.staffId)).toMatchObject({ home_country: 'IL', home_city_code: 5000, home_street: 'דיזנגוף', home_house_number: '1' });
    expect((await owner`select email, gender from app.staff_members where id = ${s.staffId ?? null}`)[0]).toMatchObject({ email: 'dana@example.invalid', gender: 'female' });
    expect((await me(token))['details']).toMatchObject({
      home_address: { country: 'IL', city_code: 5000, city_he: 'תל אביב - יפו', city_en: 'Tel Aviv - Yafo', street: 'דיזנגוף', house_number: '1' },
    });
    expect((await me(token))['profile_completion_required']).toBe(false);
  });

  it('a staff PUT without an address is 200 and stores four nulls; the address is optional (D505)', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    const res = await call('PUT', '/me/details', token, staffForm(await versionOf(token), { home_address: null }));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(await addressRow(s.staffId)).toEqual({ home_country: null, home_city_code: null, home_street: null, home_house_number: null });
    const data = await me(token);
    expect(data['profile_completion_required']).toBe(false);
    expect(data['details']).toMatchObject({ home_address: null, missing: [] });
  });

  it('a staff PUT with a city alone, or with blank fields, is 200 (blank counts as no address)', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    expect((await call('PUT', '/me/details', token, staffForm(await versionOf(token), { home_address: { city_code: 3000 } }))).status).toBe(200);
    expect(await addressRow(s.staffId)).toMatchObject({ home_country: 'IL', home_city_code: 3000, home_street: null, home_house_number: null });
    const s2 = await trainerWithPhoto();
    const t2 = await tokenFor(s2);
    const blank = { city_code: null, street: '   ', house_number: ' ' };
    expect((await call('PUT', '/me/details', t2, staffForm(await versionOf(t2), { home_address: blank }))).status).toBe(200);
    expect(await addressRow(s2.staffId)).toEqual({ home_country: null, home_city_code: null, home_street: null, home_house_number: null });
  });

  it('a staff PUT with a street and no city, or a house number and no street, is DETAILS_INCOMPLETE and moves nothing', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    const v = await versionOf(token);
    for (const home_address of [{ street: 'הרצל' }, { city_code: 3000, house_number: '5' }, { street: 'הרצל', house_number: '5' }]) {
      await expectProblem(await call('PUT', '/me/details', token, staffForm(v, { home_address })), 400, 'DETAILS_INCOMPLETE');
    }
    expect(await versionOf(token)).toBe(v);
    expect(await addressRow(s.staffId)).toEqual({ home_country: null, home_city_code: null, home_street: null, home_house_number: null });
  });

  it('a staff PUT with an unknown city, a one-letter street or a bad house number is DETAILS_INVALID (never a 500)', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    const v = await versionOf(token);
    for (const home_address of [
      { city_code: 999999 },
      { city_code: 3000000000 },
      { city_code: 0 },
      { city_code: -5 },
      { city_code: 3000, street: 'x' },
      { city_code: 3000, street: 'הרצל', house_number: '12 א' },
      { city_code: 3000, street: 'הרצל', house_number: '12345678901' },
    ]) {
      await expectProblem(await call('PUT', '/me/details', token, staffForm(v, { home_address })), 400, 'DETAILS_INVALID');
    }
    expect(await versionOf(token)).toBe(v);
  });

  it('a string address, an extra key or a mistyped city is INVALID_REQUEST', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    const v = await versionOf(token);
    for (const home_address of ['Dizengoff 1, Tel Aviv', { city_code: 3000, apartment: '4' }, { city_code: '3000' }]) {
      await expectProblem(await call('PUT', '/me/details', token, staffForm(v, { home_address })), 400, 'INVALID_REQUEST');
    }
  });

  it('a legacy street with no city, sent back unchanged, saves; changed without a city it is DETAILS_INCOMPLETE', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    await seedLegacyStreet(s.staffId!, 'הרצל 1, תל אביב');
    expect((await me(token))['details']).toMatchObject({ home_address: { country: null, city_code: null, street: 'הרצל 1, תל אביב' } });
    const same = { city_code: null, street: 'הרצל 1, תל אביב', house_number: null };
    expect((await call('PUT', '/me/details', token, staffForm(await versionOf(token), { home_address: same }))).status).toBe(200);
    expect((await addressRow(s.staffId)).home_street).toBe('הרצל 1, תל אביב');
    await expectProblem(
      await call('PUT', '/me/details', token, staffForm(await versionOf(token), { home_address: { street: 'ביאליק 2' } })),
      400,
      'DETAILS_INCOMPLETE',
    );
  });

  it('a staff PUT without a name is DETAILS_INCOMPLETE', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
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

  it('a bad birth date or email is 400 DETAILS_INVALID', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    const v = await versionOf(token);
    for (const over of [{ birth_date: '1899-12-31' }, { birth_date: '1990-02-30' }, { email: 'not-an-email' }]) {
      await expectProblem(await call('PUT', '/me/details', token, staffForm(v, over)), 400, 'DETAILS_INVALID');
    }
  });

  it('a member sending a non-empty home_address is 400 DETAILS_INVALID; an all-null object is 200', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    for (const home_address of [{ city_code: 3000 }, { street: 'הרצל' }, { house_number: '5' }]) {
      await expectProblem(
        await call('PUT', '/me/details', token, memberForm(await versionOf(token), { home_address })),
        400,
        'DETAILS_INVALID',
      );
    }
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token), { home_address: { city_code: null, street: null, house_number: null } }));
    expect(res.status).toBe(200);
    expect((await me(token))['details']).toMatchObject({ kind: 'member', home_address: null });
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
});

describe('the staff photo on the first form (D505)', () => {
  const missingOf = async (token: string): Promise<string[]> =>
    ((await me(token))['details'] as { missing: string[] }).missing;

  it('an unfinished staff PUT with no card photo is DETAILS_INCOMPLETE, moves nothing, and GET /me lists photo in missing', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer', { write: true });
    const token = await tokenFor(s);
    const v = await versionOf(token);
    const before = await owner`select name_he, name_en, email, gender from app.staff_members where id = ${s.staffId ?? null}`;
    await expectProblem(await call('PUT', '/me/details', token, staffForm(v)), 400, 'DETAILS_INCOMPLETE');
    expect(await versionOf(token)).toBe(v);
    expect(await owner`select name_he, name_en, email, gender from app.staff_members where id = ${s.staffId ?? null}`).toEqual(before);
    const missing = await missingOf(token);
    expect(missing.at(-1)).toBe('photo');
    expect(missing).toEqual(expect.arrayContaining(['gender', 'birth_date', 'email']));
    expect((await me(token))['profile_completion_required']).toBe(true);
  });

  it('a staff member saves their own card photo first, then PUT is 200 and missing has no photo', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer', { write: true });
    const token = await tokenFor(s);
    expect(await missingOf(token)).toContain('photo');
    await savePhoto(b, s, 'trainer', s.staffId!);
    expect(await missingOf(token)).not.toContain('photo');
    const res = await call('PUT', '/me/details', token, staffForm(await versionOf(token)));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(((await res.json()) as Envelope<{ details: { missing: string[] } }>).data?.details.missing).toEqual([]);
    expect((await me(token))['profile_completion_required']).toBe(false);
  });

  it('a photo a manager saved on the trainer card before the first sign-in: no photo in missing, PUT 200', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const s = await seedStaffActor(b, 'trainer', { write: true });
    await savePhoto(b, manager, 'manager', s.staffId!, { reason: 'before the first sign-in' });
    const token = await tokenFor(s);
    expect(await missingOf(token)).not.toContain('photo');
    const res = await call('PUT', '/me/details', token, staffForm(await versionOf(token)));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  });

  it("a photo on the card of the account's other branch only: PUT 200", async () => {
    const b = await seedBranch();
    const elsewhere = await seedBranchIn(b.orgId);
    const s = await seedStaffActor(b, 'trainer', { write: true });
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${elsewhere.orgId}, ${elsewhere.branchId}, ${s.staffId ?? null}, 'trainer', true, true)`;
    await seedStaffCardPhoto(elsewhere, s.staffId!);
    const token = await tokenFor(s);
    expect(await missingOf(token)).not.toContain('photo');
    const res = await call('PUT', '/me/details', token, staffForm(await versionOf(token)));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  });

  it('a confirmed member who later became staff: the reopened form saves without a photo', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const token = await tokenFor(m);
    expect((await call('PUT', '/me/details', token, memberForm(await versionOf(token)))).status).toBe(200);
    const [{ phone }] = (await owner`select verified_phone_e164 as phone from app.app_accounts where id = ${m.accountId}`) as unknown as [{ phone: string }];
    const staffId = randomUUID();
    // one phone is a client's or a staff member's, so the client record is revoked before the staff row takes the phone
    await owner`update app.member_records set admission_state = 'revoked' where id = ${m.memberId}`;
    await owner`
      insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
      values (${staffId}, ${b.orgId}, ${m.accountId}, ${'staff-' + staffId}, 'active', ${phone})`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, true)`;
    const details = (await me(token))['details'] as { kind: string; missing: string[]; name_en: string };
    expect(details.kind).toBe('staff');
    expect(details.missing).not.toContain('photo');
    expect(details.missing).toEqual(expect.arrayContaining(['email']));
    // the staff record already holds a name (its display name), which a reopened form must send back as it is
    const res = await call('PUT', '/me/details', token, staffForm(await versionOf(token), { name_en: details.name_en }));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  });

  it("a member's missing never lists photo", async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    expect(await missingOf(token)).toEqual(['gender', 'birth_date']);
    expect((await call('PUT', '/me/details', token, memberForm(await versionOf(token)))).status).toBe(200);
    expect(await missingOf(token)).toEqual([]);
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
      await call('PATCH', '/me/details', token, { home_address: { city_code: 3000, street: 'הרצל' }, expected_version: v2 }),
      400,
      'DETAILS_INVALID',
    );
    // the key in any form is refused for a member: null and {} as well
    for (const home_address of [null, {}]) {
      await expectProblem(await call('PATCH', '/me/details', token, { home_address, expected_version: v2 }), 400, 'DETAILS_INVALID');
    }
    // A member may clear the email.
    const cleared = await call('PATCH', '/me/details', token, { email: null, expected_version: v2 });
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as Envelope<{ details: { email: unknown } }>).data?.details.email).toBeNull();
  });

  it('a staff member changes the home address; clearing the email is 400 DETAILS_INCOMPLETE', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    await call('PUT', '/me/details', token, staffForm(await versionOf(token)));
    const ok = await call('PATCH', '/me/details', token, {
      home_address: { city_code: 3000, street: 'אלנבי', house_number: '5' },
      expected_version: await versionOf(token),
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Envelope<{ details: { home_address: unknown } }>).data?.details.home_address).toEqual({
      country: 'IL',
      city_code: 3000,
      city_he: 'ירושלים',
      city_en: 'Jerusalem',
      street: 'אלנבי',
      house_number: '5',
    });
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
    const [row] = await owner`select email, home_street from app.staff_members where id = ${s.staffId ?? null}`;
    expect(row).toMatchObject({ email: 'dana@example.invalid', home_street: 'אלנבי' });
  });

  it('a staff PATCH clears the address with null, {} or blank fields; each moves the version by one', async () => {
    for (const clear of [null, {}, { city_code: null, street: ' ', house_number: '' }]) {
      const s = await trainerWithPhoto();
      const token = await tokenFor(s);
      expect((await call('PUT', '/me/details', token, staffForm(await versionOf(token)))).status).toBe(200);
      const v = await versionOf(token);
      const res = await call('PATCH', '/me/details', token, { home_address: clear, expected_version: v });
      expect(res.status, JSON.stringify(clear)).toBe(200);
      expect(await versionOf(token)).toBe(v + 1);
      expect(await addressRow(s.staffId)).toEqual({ home_country: null, home_city_code: null, home_street: null, home_house_number: null });
      expect((await me(token))['details']).toMatchObject({ home_address: null });
    }
  });

  it('a staff PATCH without the key leaves the address alone, a legacy street included', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    await seedLegacyStreet(s.staffId!, 'הרצל 1, תל אביב');
    const res = await call('PATCH', '/me/details', token, { email: 'legacy@example.invalid', expected_version: await versionOf(token) });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(await addressRow(s.staffId)).toMatchObject({ home_street: 'הרצל 1, תל אביב', home_city_code: null });
  });

  it('a legacy street changed with no city is DETAILS_INCOMPLETE; with city 3000 it saves and the country is IL', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    await seedLegacyStreet(s.staffId!, 'הרצל 1, תל אביב');
    const v = await versionOf(token);
    await expectProblem(await call('PATCH', '/me/details', token, { home_address: { street: 'ביאליק' }, expected_version: v }), 400, 'DETAILS_INCOMPLETE');
    expect(await versionOf(token)).toBe(v);
    const ok = await call('PATCH', '/me/details', token, { home_address: { city_code: 3000, street: 'ביאליק' }, expected_version: v });
    expect(ok.status).toBe(200);
    expect(await addressRow(s.staffId)).toMatchObject({ home_country: 'IL', home_city_code: 3000, home_street: 'ביאליק' });
  });

  it('a staff PATCH with a legacy address sent back unchanged is 200', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    await seedLegacyStreet(s.staffId!, 'הרצל 1, תל אביב');
    const res = await call('PATCH', '/me/details', token, { home_address: { street: 'הרצל 1, תל אביב' }, expected_version: await versionOf(token) });
    expect(res.status).toBe(200);
  });

  it('a staff PATCH with an unknown city, a bad street or a bad house number is DETAILS_INVALID; a broken tree DETAILS_INCOMPLETE', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    const v = await versionOf(token);
    for (const home_address of [{ city_code: 999999 }, { city_code: 3000000000 }, { city_code: 3000, street: 'x' }, { city_code: 3000, street: 'הרצל', house_number: '12 א' }]) {
      await expectProblem(await call('PATCH', '/me/details', token, { home_address, expected_version: v }), 400, 'DETAILS_INVALID');
    }
    for (const home_address of [{ street: 'הרצל' }, { city_code: 3000, house_number: '5' }]) {
      await expectProblem(await call('PATCH', '/me/details', token, { home_address, expected_version: v }), 400, 'DETAILS_INCOMPLETE');
    }
    expect(await versionOf(token)).toBe(v);
  });

  it('two concurrent address PATCHes with the same expected_version: one 200, one 409', async () => {
    const s = await seedStaffActor(await seedBranch(), 'trainer');
    const token = await tokenFor(s);
    const v = await versionOf(token);
    const [a, b] = await Promise.all([
      call('PATCH', '/me/details', token, { home_address: { city_code: 3000 }, expected_version: v }),
      call('PATCH', '/me/details', token, { home_address: { city_code: 5000 }, expected_version: v }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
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

// Q1 (D542, D543): the form sends first and last names; the full-name fields stay as legacy input of the installed apps.
describe('PUT /me/details with first and last names', () => {
  const NO_NAMES = { name_he: undefined, name_en: undefined };
  const staffParts = (version: number, over: Record<string, unknown> = {}) =>
    staffForm(version, { ...NO_NAMES, first_name_he: 'דנה', last_name_he: 'לוי', first_name_en: 'Dana', last_name_en: 'Levi', ...over });
  const staffRow = async (staffId: string | undefined) => ({
    ...(await owner`select first_name_he, last_name_he, first_name_en, last_name_en, name_he, name_en
                      from app.staff_members where id = ${staffId ?? null}`)[0],
  });

  it('parts_body_saves_and_answers_parts', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const parts = { first_name_he: 'אנה מריה', last_name_he: 'כהן', first_name_en: 'Anna', last_name_en: 'Cohen' };
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token), { ...NO_NAMES, ...parts }));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    const data = ((await res.json()) as Envelope<{ details: Record<string, unknown> }>).data;
    expect(data?.details).toMatchObject({ ...parts, name_he: 'אנה מריה כהן', name_en: 'Anna Cohen', missing: [] });
    expect((await me(token))['details']).toMatchObject(parts);
  });

  it('legacy_body_still_saves', async () => {
    const m = await seedMemberActor(await seedBranch());
    const token = await tokenFor(m);
    const res = await call('PUT', '/me/details', token, memberForm(await versionOf(token), { name_en: 'Dana Ben David' }));
    expect(res.status).toBe(200);
    expect((await me(token))['details']).toMatchObject({
      name_he: null,
      name_en: 'Dana Ben David',
      first_name_he: null,
      last_name_he: null,
      first_name_en: 'Dana',
      last_name_en: 'Ben David',
    });
    // a one-word full name from an installed app is NAME_INVALID
    const m2 = await seedMemberActor(await seedBranch());
    const t2 = await tokenFor(m2);
    await expectProblem(await call('PUT', '/me/details', t2, memberForm(await versionOf(t2), { name_en: 'Dana' })), 400, 'NAME_INVALID');
  });

  it('staff_half_language_is_name_invalid', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    const v = await versionOf(token);
    await expectProblem(await call('PUT', '/me/details', token, staffParts(v, { last_name_en: null })), 400, 'NAME_INVALID');
    await expectProblem(await call('PUT', '/me/details', token, staffParts(v, { last_name_he: undefined })), 400, 'NAME_INVALID');
    // a language with neither part is missing, as before
    await expectProblem(
      await call('PUT', '/me/details', token, staffParts(v, { first_name_en: null, last_name_en: null })),
      400,
      'DETAILS_INCOMPLETE',
    );
    expect(await versionOf(token)).toBe(v);
    const ok = await call('PUT', '/me/details', token, staffParts(v));
    expect(ok.status).toBe(200);
    expect(await staffRow(s.staffId)).toEqual({
      first_name_he: 'דנה',
      last_name_he: 'לוי',
      first_name_en: 'Dana',
      last_name_en: 'Levi',
      name_he: 'דנה לוי',
      name_en: 'Dana Levi',
    });
  });

  it('first_form_prefilled_one_word_needs_last', async () => {
    const m = await seedMemberActor(await seedBranch());
    await owner`update app.customers c set first_name_he = 'דנה', last_name_he = null, first_name_en = null, last_name_en = null
                  from app.member_records r where r.id = ${m.memberId} and c.id = r.customer_id`;
    const token = await tokenFor(m);
    expect((await me(token))['details']).toMatchObject({ name_he: 'דנה', first_name_he: 'דנה', last_name_he: null });
    const v = await versionOf(token);
    const back = { ...NO_NAMES, first_name_he: 'דנה', last_name_he: null, first_name_en: null, last_name_en: null };
    await expectProblem(await call('PUT', '/me/details', token, memberForm(v, back)), 400, 'NAME_INVALID');
    await expectProblem(await call('PUT', '/me/details', token, memberForm(v, { name_he: 'דנה', name_en: null })), 400, 'NAME_INVALID');
    const ok = await call('PUT', '/me/details', token, memberForm(v, { ...back, last_name_he: 'כהן' }));
    expect(ok.status).toBe(200);
    expect((await me(token))['details']).toMatchObject({ name_he: 'דנה כהן', first_name_he: 'דנה', last_name_he: 'כהן' });
  });

  it('reopened_form_keeps_a_held_language_whole', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    expect((await call('PUT', '/me/details', token, staffParts(await versionOf(token)))).status).toBe(200);
    // staff later leave a one-word Hebrew name and clear the English one: the form opens again for the English name
    await owner`update app.staff_members set first_name_he = 'דנה', last_name_he = null, first_name_en = null, last_name_en = null
                  where id = ${s.staffId ?? null}`;
    const details = (await me(token))['details'] as { locked: string[]; missing: string[] };
    expect(details.locked).toEqual(['name_he', 'gender', 'birth_date']);
    expect(details.missing).toEqual(['name_en']);
    const res = await call(
      'PUT',
      '/me/details',
      token,
      staffParts(await versionOf(token), { first_name_he: 'דנה', last_name_he: null, first_name_en: 'Dana', last_name_en: 'Cohen' }),
    );
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(await staffRow(s.staffId)).toEqual({
      first_name_he: 'דנה',
      last_name_he: null,
      first_name_en: 'Dana',
      last_name_en: 'Cohen',
      name_he: 'דנה',
      name_en: 'Dana Cohen',
    });
    // a held language with no keys at all passes too
    await owner`update app.staff_members set first_name_en = null, last_name_en = null where id = ${s.staffId ?? null}`;
    const none = await call(
      'PUT',
      '/me/details',
      token,
      staffParts(await versionOf(token), { first_name_he: undefined, last_name_he: undefined, first_name_en: 'Dana', last_name_en: 'Levi' }),
    );
    expect(none.status, JSON.stringify(await none.clone().json())).toBe(200);
    expect(await staffRow(s.staffId)).toMatchObject({ first_name_he: 'דנה', last_name_he: null, name_en: 'Dana Levi' });
  });

  it('locked_language_sent_changed_is_forbidden', async () => {
    const s = await trainerWithPhoto();
    const token = await tokenFor(s);
    expect((await call('PUT', '/me/details', token, staffParts(await versionOf(token)))).status).toBe(200);
    await owner`update app.staff_members set first_name_he = 'דנה', last_name_he = null, first_name_en = null, last_name_en = null
                  where id = ${s.staffId ?? null}`;
    const v = await versionOf(token);
    const en = { first_name_en: 'Dana', last_name_en: 'Cohen' };
    for (const over of [
      { first_name_he: 'דנה', last_name_he: 'כהן', ...en },
      { first_name_he: 'דנית', last_name_he: null, ...en },
      { first_name_he: undefined, last_name_he: undefined, name_he: 'דנה כהן', ...en },
    ]) {
      await expectProblem(await call('PUT', '/me/details', token, staffParts(v, over)), 403, 'FORBIDDEN');
    }
    expect(await versionOf(token)).toBe(v);
    expect(await staffRow(s.staffId)).toMatchObject({ first_name_he: 'דנה', last_name_he: null, first_name_en: null });
  });
});
