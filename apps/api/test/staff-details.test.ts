import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { applyApiContext, connect, owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, seedBranchIn, seedStaffActor, seedStaffCardPhoto, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// D464-D467 (Task 6b): a staff member's gender and birth date over HTTP, against the real database. Staff are registered
// with phone and roles only (D466), and only staff.admin ever reads a staff member's birth date, email and home address.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let fitness: Actor;
let b2: Branch;
let manager2: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Opts = { branch?: Branch; key?: string };

const BIRTH = '1988-08-08';
const EMAIL = 'staff.one@example.invalid';
const STREET = 'רחוב בן יהודה';
const ADDRESS = { country: 'IL', city_code: 3000, city_he: 'ירושלים', city_en: 'Jerusalem', street: STREET, house_number: '12א' };

beforeAll(async () => {
  w = await seedBookingWorld();
  fitness = await seedStaffActor(w.b, 'fitness_manager', { write: true });
  b2 = await seedBranchIn(w.b.orgId);
  manager2 = await seedStaffActor(b2, 'manager', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  opts: Opts = {},
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(`/api/v1/branches/${(opts.branch ?? w.b).branchId}/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body['code']).toBe(code);
}

const patchDetails = (actor: Actor, role: string, id: string, body: Record<string, unknown>, opts: Opts = {}) =>
  send('PATCH', actor, role, `staff/${id}/details`, body, opts);

const versionOf = async (id: string): Promise<number> =>
  Number((await owner`select version from app.staff_members where id = ${id}`)[0]!['version']);
const stored = async (id: string) =>
  (await owner`select gender, birth_date::text as birth_date, email, home_country, home_city_code, home_street, home_house_number
    from app.staff_members where id = ${id}`)[0]!;
const STORED_ADDRESS = { home_country: 'IL', home_city_code: 3000, home_street: STREET, home_house_number: '12א' };
const detailsAudit = (id: string) =>
  owner`select subject_kind, actor_role, actor_staff_id::text as staff, operation_id, before_redacted, after_redacted
    from app.audit_log where subject_id = ${id} and action = 'staff.details'`;

/** A trainer of the world's branch with an account, a gender, a birth date, an email and a home address stored. */
async function person(): Promise<Person> {
  const s = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
  await owner`update app.staff_members set gender = 'female', birth_date = ${BIRTH}::date, email = ${EMAIL},
    home_country = 'IL', home_city_code = 3000, home_street = ${STREET}, home_house_number = '12א'
    where id = ${s.staffId}`;
  return s;
}

describe('adding staff with phone and roles only (D466)', () => {
  it('creating staff with phone and roles only succeeds', async () => {
    const phone = randomPhone();
    const res = await send('POST', w.manager, 'manager', 'staff', { phone_e164: phone, roles: ['receptionist'] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ phone_e164: phone, roles: ['receptionist'], state: 'invited' });
    const row = (await owner`select name_he, name_en, display_name from app.staff_members where id = ${res.body['data']['staff_id']}`)[0]!;
    expect(row).toMatchObject({ name_he: null, name_en: null, display_name: null });
    // the letter rule still holds for a name that is sent
    expectProblem(await send('POST', w.manager, 'manager', 'staff', { phone_e164: randomPhone(), roles: ['trainer'], name_he: 'Dana' }), 400, 'NAME_INVALID');
  });
});

describe('PATCH staff/:id/details', () => {
  it('PATCH staff details needs staff.admin; fitness manager 403, receptionist 403', async () => {
    const s = await person();
    const body = { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) };
    expectProblem(await patchDetails(fitness, 'fitness_manager', s.staffId, body), 403, 'FORBIDDEN');
    expectProblem(await patchDetails(w.receptionist, 'receptionist', s.staffId, body), 403, 'FORBIDDEN');
    expectProblem(await patchDetails(w.trainerA, 'trainer', s.staffId, body), 403, 'FORBIDDEN');
    expect(await stored(s.staffId)).toMatchObject({ gender: 'female', birth_date: BIRTH });
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
  });

  it('a manager of another branch is refused', async () => {
    const s = await person();
    const body = { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) };
    expectProblem(await patchDetails(manager2, 'manager', s.staffId, body, { branch: b2 }), 404, 'NOT_FOUND');
    expect(await stored(s.staffId)).toMatchObject({ gender: 'female' });
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
  });

  it("a staff gender edit moves the staff member's account form_of_address", async () => {
    const s = await person();
    const formOf = async () => (await owner`select form_of_address from app.app_accounts where id = ${s.accountId}`)[0]!['form_of_address'];
    const res = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ staff_id: s.staffId, gender: 'male', birth_date: BIRTH });
    expect(await formOf()).toBe('masculine');
    const back = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'female', birth_date: BIRTH, expected_version: res.body['data']['version'] });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(await formOf()).toBe('feminine');
  });

  it('the audit row holds before and after', async () => {
    const s = await person();
    const version = await versionOf(s.staffId);
    const res = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'other', birth_date: '1985-03-03', expected_version: version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['version']).toBeGreaterThan(version);
    const rows = await detailsAudit(s.staffId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject_kind: 'staff',
      actor_role: 'manager',
      staff: w.manager.staffId,
      before_redacted: { gender: 'female', birth_date: BIRTH },
      after_redacted: { gender: 'other', birth_date: '1985-03-03' },
    });
    expect(rows[0]!['operation_id']).not.toBeNull();
    // the same values again change nothing and write no second audit row
    const again = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'other', birth_date: '1985-03-03', expected_version: res.body['data']['version'] });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await detailsAudit(s.staffId)).toHaveLength(1);
    // email and home address are untouched
    expect(await stored(s.staffId)).toMatchObject({ email: EMAIL, ...STORED_ADDRESS });
  });

  it('a staff details PATCH with a key the body does not know is 400 INVALID_REQUEST', async () => {
    const s = await person();
    const base = { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) };
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, { ...base, phone_e164: '+972501234567' }), 400, 'INVALID_REQUEST');
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, { ...base, home_address: { city_code: 5000, zip: '1' } }), 400, 'INVALID_REQUEST');
    expect(await stored(s.staffId)).toMatchObject({ gender: 'female', email: EMAIL, ...STORED_ADDRESS });
  });

  it('a stale version is 409, a bad date is 400 DETAILS_INVALID, null clears, a replay writes one audit row', async () => {
    const s = await person();
    const version = await versionOf(s.staffId);
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: version + 3 }), 409, 'VERSION_CONFLICT');
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: '2027-01-05', expected_version: version }), 400, 'DETAILS_INVALID');
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: '2000-02-30', expected_version: version }), 400, 'DETAILS_INVALID');
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, { gender: 'robot', birth_date: BIRTH, expected_version: version }), 400, 'INVALID_REQUEST');
    expect(await stored(s.staffId)).toMatchObject({ gender: 'female', birth_date: BIRTH });
    const key = randomUUID();
    const body = { gender: null, birth_date: null, expected_version: version };
    const first = await patchDetails(w.manager, 'manager', s.staffId, body, { key });
    const second = await patchDetails(w.manager, 'manager', s.staffId, body, { key });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await stored(s.staffId)).toMatchObject({ gender: null, birth_date: null });
    expect(await detailsAudit(s.staffId)).toHaveLength(1);
  });
});

describe('the start date in a details write (D510)', () => {
  const startedOf = async (id: string) =>
    (await owner`select started_on::text as d from app.staff_members where id = ${id}`)[0]!['d'] as string | null;
  const base = async (id: string) => ({ gender: 'female', birth_date: BIRTH, expected_version: await versionOf(id) });

  it('a write with started_on sets it, changes it, and null clears it; the answer and the audit rows carry it', async () => {
    const s = await person();
    expect(await startedOf(s.staffId)).toBeNull();
    const set = await patchDetails(w.manager, 'manager', s.staffId, { ...(await base(s.staffId)), started_on: '2015-06-07' });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body['data']['started_on']).toBe('2015-06-07');
    expect(await startedOf(s.staffId)).toBe('2015-06-07');
    const changed = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'female', birth_date: BIRTH, started_on: '2020-01-01', expected_version: set.body['data']['version'] });
    expect(changed.body['data']['started_on']).toBe('2020-01-01');
    const cleared = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'female', birth_date: BIRTH, started_on: null, expected_version: changed.body['data']['version'] });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(await startedOf(s.staffId)).toBeNull();
    expect(cleared.body['data']['started_on'] ?? null).toBeNull();
    const rows = await detailsAudit(s.staffId);
    expect(rows).toHaveLength(3);
    const images = rows.map((r) => [r['before_redacted']['started_on'], r['after_redacted']['started_on']]);
    expect(images).toContainEqual([null, '2015-06-07']);
    expect(images).toContainEqual(['2015-06-07', '2020-01-01']);
    expect(images).toContainEqual(['2020-01-01', null]);
  });

  it('a write without started_on leaves it alone and keeps it out of the audit images', async () => {
    const s = await person();
    await owner`update app.staff_members set started_on = '2015-06-07' where id = ${s.staffId}`;
    const res = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['started_on']).toBe('2015-06-07');
    expect(await startedOf(s.staffId)).toBe('2015-06-07');
    const [row] = await detailsAudit(s.staffId);
    expect(row!['before_redacted']).not.toHaveProperty('started_on');
    expect(row!['after_redacted']).not.toHaveProperty('started_on');
  });

  it('the same date again changes nothing and writes no audit row', async () => {
    const s = await person();
    await owner`update app.staff_members set started_on = '2015-06-07' where id = ${s.staffId}`;
    const version = await versionOf(s.staffId);
    const res = await patchDetails(w.manager, 'manager', s.staffId, { ...(await base(s.staffId)), started_on: '2015-06-07' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await versionOf(s.staffId)).toBe(version);
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
  });

  it('an invalid started_on is 400 DETAILS_INVALID and writes nothing (today is 2027-01-04)', async () => {
    const s = await person();
    for (const bad of ['1979-12-31', '2028-01-05', '2027-02-30', 'soon', '2020-1-1']) {
      expectProblem(
        await patchDetails(w.manager, 'manager', s.staffId, { ...(await base(s.staffId)), started_on: bad }),
        400,
        'DETAILS_INVALID',
      );
    }
    expect(await startedOf(s.staffId)).toBeNull();
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
    // the edges are accepted: the first day, and one year after today
    for (const ok of ['1980-01-01', '2028-01-04']) {
      const res = await patchDetails(w.manager, 'manager', s.staffId, { ...(await base(s.staffId)), started_on: ok });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await startedOf(s.staffId)).toBe(ok);
    }
  });

  it("a start-date-only edit writes only that column: the gender, the birth date and the account's form of address stay", async () => {
    const s = await person();
    await owner`update app.app_accounts set form_of_address = 'masculine' where id = ${s.accountId}`; // the record says female
    const version = await versionOf(s.staffId);
    const res = await patchDetails(w.manager, 'manager', s.staffId, { ...(await base(s.staffId)), started_on: '2015-06-07' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await versionOf(s.staffId)).toBeGreaterThan(version);
    expect(await stored(s.staffId)).toMatchObject({ gender: 'female', birth_date: BIRTH, email: EMAIL, ...STORED_ADDRESS });
    expect((await owner`select form_of_address from app.app_accounts where id = ${s.accountId}`)[0]!['form_of_address']).toBe('masculine');
  });

  it('a fitness manager cannot write it (403) and the date stays', async () => {
    const s = await person();
    expectProblem(
      await patchDetails(fitness, 'fitness_manager', s.staffId, { ...(await base(s.staffId)), started_on: '2015-06-07' }),
      403,
      'FORBIDDEN',
    );
    expect(await startedOf(s.staffId)).toBeNull();
  });
});

describe('lock order and the columns a details edit writes (issue #164)', () => {
  const formOf = async (accountId: string) =>
    (await owner`select form_of_address from app.app_accounts where id = ${accountId}`)[0]!['form_of_address'];

  /** A trainer whose account's form of address was set apart from the record's gender (as the owner). */
  async function apart(form: 'masculine' | 'feminine'): Promise<Person> {
    const s = await person();
    await owner`update app.app_accounts set form_of_address = ${form} where id = ${s.accountId}`;
    return s;
  }

  it("a birth-date-only edit leaves the account's form of address alone", async () => {
    const s = await apart('masculine'); // the record says female
    const res = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'female', birth_date: '1990-01-02', expected_version: await versionOf(s.staffId) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await stored(s.staffId)).toMatchObject({ gender: 'female', birth_date: '1990-01-02' });
    expect(await formOf(s.accountId)).toBe('masculine');
  });

  it("a gender edit still moves the account's form of address", async () => {
    const s = await apart('feminine');
    const res = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await formOf(s.accountId)).toBe('masculine');
  });

  it('a gender edit waits for the account row without holding the staff row, then completes', async () => {
    const s = await person();
    const holder = connect();
    try {
      await holder`begin`;
      await holder`select 1 from app.app_accounts where id = ${s.accountId} for update`;
      const [pid] = await holder`select pg_backend_pid() as pid`;
      const call = patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) });
      await waitUntilBlockedBy(pid!['pid'] as number);
      expect(await staffRowFree(s.staffId)).toBe(true);
      await holder`commit`;
      const res = await call;
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await formOf(s.accountId)).toBe('masculine');
    } finally {
      await holder.end({ timeout: 5 });
    }
  });

  it("a gender edit that waited for the person's own details save answers VERSION_CONFLICT, never a 503 or a deadlock", async () => {
    const s = await person();
    // the person's form needs a staff photo (D505), so the card holds one before the save
    await seedStaffCardPhoto(w.b, s.staffId);
    const version = await versionOf(s.staffId);
    const holder = connect();
    try {
      await holder`begin`;
      await holder`set local lock_timeout = '10s'`;
      // The person's own save, as app_api with the account context of a /me call; it keeps its locks until the commit.
      await holder`set local role app_api`;
      const ctx = { orgId: '', branchId: '', actor: { ...s, role: 'account' as const } };
      await applyApiContext(holder as unknown as postgres.TransactionSql, ctx);
      const [pid] = await holder`select pg_backend_pid() as pid`;
      await holder`select app.set_my_details(${null}::text, ${'Dana Levi'}::text, ${'other'}::text, ${BIRTH}::date, ${EMAIL}::text, ${3000}::integer, ${STREET}::text, ${'12א'}::text)`;
      const call = patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: version });
      await waitUntilBlockedBy(pid!['pid'] as number);
      await holder`commit`;
      // The person's save ran first and moved the staff row's version (its touch trigger), so the manager's edit, which
      // carried the old version, is refused once it gets the locks: the manager reads again. The person's save stands.
      expectProblem(await call, 409, 'VERSION_CONFLICT');
      expect((await stored(s.staffId))['gender']).toBe('other');
      expect(await formOf(s.accountId)).toBe('prefer_not_to_say');
    } finally {
      await holder.end({ timeout: 5 });
    }
  });

  it('a phone that moved while the edit waited is read again: the answer comes from the row as it is now, not a 503', async () => {
    const s = await person();
    const [row] = await owner`select phone_e164 from app.staff_members where id = ${s.staffId}`;
    const version = await versionOf(s.staffId);
    const holder = connect();
    try {
      await holder`begin`;
      await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + (row!['phone_e164'] as string)}, 0))`;
      const [pid] = await holder`select pg_backend_pid() as pid`;
      const call = patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: version });
      await waitUntilBlockedBy(pid!['pid'] as number);
      // The ordered lock read the old phone; the phone moves before the lock is granted, so the first try ends with SQLSTATE 40001.
      await holder`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${s.staffId}`;
      await holder`commit`;
      const res = await call;
      // The rerun locks by the new phone and finds the row's version moved with it.
      expect({ status: res.status, code: res.body['code'] }, JSON.stringify(res.body)).toEqual({ status: 409, code: 'VERSION_CONFLICT' });
    } finally {
      await holder.end({ timeout: 5 });
    }
  });
});

async function waitUntilBlockedBy(holderPid: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [r] = await owner`select 1 as blocked from pg_stat_activity where ${holderPid} = any(pg_blocking_pids(pid))`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`nothing ever waited on backend ${holderPid}`);
}

/** True when another connection can lock the staff row at once. */
async function staffRowFree(staffId: string): Promise<boolean> {
  const c = connect();
  try {
    await c`begin`;
    await c`select 1 from app.staff_members where id = ${staffId} for update nowait`;
    await c`rollback`;
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === '55P03') return false;
    throw err;
  } finally {
    await c.end({ timeout: 5 });
  }
}

describe('staff details reach only staff.admin (D467)', () => {
  const HIDDEN = ['gender', 'birth_date', 'email', 'home_address', 'city_he', 'city_en', 'street', 'house_number'];

  it('the staff list carries them for a branch manager and is 403 for a fitness manager and a receptionist', async () => {
    const s = await person();
    const list = await send('GET', w.manager, 'manager', 'staff');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const row = list.body['data']['staff'].find((r: Json) => r['staff_id'] === s.staffId);
    expect(row).toMatchObject({ gender: 'female', birth_date: BIRTH, email: EMAIL, home_address: ADDRESS });
    // the whole object, not a text: the city by code and by both names (D507)
    expect(Object.keys(row.home_address).sort()).toEqual(['city_code', 'city_en', 'city_he', 'country', 'house_number', 'street']);
    expectProblem(await send('GET', fitness, 'fitness_manager', 'staff'), 403, 'FORBIDDEN');
    expectProblem(await send('GET', w.receptionist, 'receptionist', 'staff'), 403, 'FORBIDDEN');
  });

  it("S's card and the team list carry none of them for a member, a receptionist and a fitness manager", async () => {
    const s = await person();
    const viewers: [string, Actor, string][] = [
      ['member', w.mA, 'member'],
      ['receptionist', w.receptionist, 'receptionist'],
      ['fitness_manager', fitness, 'fitness_manager'],
    ];
    for (const [name, viewer, role] of viewers) {
      const card = await send('GET', viewer, role, `staff/${s.staffId}/card`);
      expect(card.status, `${name} card ${JSON.stringify(card.body)}`).toBe(200);
      const text = JSON.stringify(card.body);
      for (const key of HIDDEN) expect(text, `${name} card ${key}`).not.toContain(`"${key}"`);
      for (const value of [BIRTH, EMAIL, STREET, ADDRESS.city_he]) expect(text, `${name} card value`).not.toContain(value);
      const team = await send('GET', viewer, role, 'team');
      expect(team.status, `${name} team`).toBe(200);
      expect(team.body['data'].some((r: Json) => r['staff_id'] === s.staffId), `${name} team lists S`).toBe(true);
      const teamText = JSON.stringify(team.body);
      for (const key of HIDDEN) expect(teamText, `${name} team ${key}`).not.toContain(`"${key}"`);
      for (const value of [BIRTH, EMAIL, STREET, ADDRESS.city_he]) expect(teamText, `${name} team value`).not.toContain(value);
    }
  });
});

describe('the database barrier keeps the staff.admin view (D506)', () => {
  const addressOf = async (id: string): Promise<unknown> =>
    (
      await owner`select app.home_address_json(home_country, home_city_code, home_street, home_house_number) as j
        from app.staff_members where id = ${id}`
    )[0]!['j'];
  const listRow = (res: Res, id: string): Json => res.body['data']['staff'].find((r: Json) => r['staff_id'] === id);
  const SAME = { email: EMAIL, home_address: ADDRESS, birth_date: BIRTH };

  it('the list row carries email, home_address and birth_date exactly as the database gives them', async () => {
    const s = await person();
    const list = await send('GET', w.manager, 'manager', 'staff');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const row = listRow(list, s.staffId);
    expect(row['email']).toBe(EMAIL);
    expect(row['birth_date']).toBe(BIRTH);
    expect(JSON.stringify(row['home_address'])).toBe(JSON.stringify(await addressOf(s.staffId)));
    expect(row['home_address']).toEqual(ADDRESS);
  });

  it("a vice manager's list carries them too", async () => {
    const s = await person();
    const vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
    const list = await send('GET', vice, 'vice_manager', 'staff');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(listRow(list, s.staffId)).toMatchObject(SAME);
  });

  it('the write answers carry them: names, details, access off and on, a role added', async () => {
    const s = await person();
    const names = await send('PATCH', w.manager, 'manager', `staff/${s.staffId}/names`, {
      name_he: 'דנה לוי',
      name_en: 'Dana Levi',
      expected_version: await versionOf(s.staffId),
    });
    expect(names.status, JSON.stringify(names.body)).toBe(200);
    expect(names.body['data']).toMatchObject(SAME);
    const details = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'female', birth_date: BIRTH, expected_version: names.body['data']['version'] });
    expect(details.status, JSON.stringify(details.body)).toBe(200);
    expect(details.body['data']).toMatchObject(SAME);
    const off = await send('PUT', w.manager, 'manager', `staff/${s.staffId}/access`, { access: 'off', expected_version: details.body['data']['version'] });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body['data']).toMatchObject({ access: 'off', ...SAME });
    const on = await send('PUT', w.manager, 'manager', `staff/${s.staffId}/access`, { access: 'on', expected_version: off.body['data']['version'] });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body['data']).toMatchObject({ access: 'on', ...SAME });
    const added = await send('POST', w.manager, 'manager', `staff/${s.staffId}/roles`, {
      add: ['consultant'],
      remove: [],
      reason: 'test',
      expected_version: on.body['data']['version'],
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body['data']['roles']).toContain('consultant');
    expect(added.body['data']).toMatchObject(SAME);
  });

  it('removing the last role here keeps them when no grant is left anywhere', async () => {
    const s = await person();
    const res = await send('POST', w.manager, 'manager', `staff/${s.staffId}/roles`, {
      add: [],
      remove: ['trainer'],
      reason: 'test',
      expected_version: await versionOf(s.staffId),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ state: 'disabled', roles: [], ...SAME });
  });

  it('removing the last role here from a person who keeps a role in another branch answers without them (Finding 1)', async () => {
    const s = await person();
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b2.orgId}, ${b2.branchId}, ${s.staffId}, 'receptionist', true, true)`;
    const res = await send('POST', w.manager, 'manager', `staff/${s.staffId}/roles`, {
      add: [],
      remove: ['trainer'],
      reason: 'test',
      expected_version: await versionOf(s.staffId),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ roles: [], email: null, home_address: null, birth_date: null });
    // the branch that holds the person's role still sees them with every value
    const list = await send('GET', manager2, 'manager', 'staff', undefined, { branch: b2 });
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(listRow(list, s.staffId)).toMatchObject(SAME);
  });
});

describe('a manager changes the email and the home address (D512d)', () => {
  const NEW_EMAIL = 'changed.by.manager@example.invalid';
  const NEW_ADDRESS = { city_code: 5000, street: 'הרצל', house_number: '7' };
  const body = async (id: string, extra: Record<string, unknown> = {}) => ({ gender: 'female', birth_date: BIRTH, expected_version: await versionOf(id), ...extra });
  const contactEvents = (id: string) =>
    owner`select aggregate_kind, event_kind, payload, dedup_key, aggregate_version::int as v, branch_id::text as branch
      from app.outbox_events where aggregate_id = ${id}::uuid and event_kind = 'staff.contact_changed' order by occurred_at, id`;
  let vice: Actor;
  beforeAll(async () => {
    vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
  });

  it('a vice manager sets both: 200 with the row, the version moved, one audit row with exactly the changed keys, one outbox row of the staff id alone', async () => {
    const s = await person();
    const version = await versionOf(s.staffId);
    const res = await patchDetails(vice, 'vice_manager', s.staffId, await body(s.staffId, { email: NEW_EMAIL, home_address: NEW_ADDRESS }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ email: NEW_EMAIL, home_address: { country: 'IL', ...NEW_ADDRESS } });
    expect(res.body['data']['version']).toBeGreaterThan(version);
    expect(await stored(s.staffId)).toMatchObject({ email: NEW_EMAIL, home_country: 'IL', home_city_code: 5000, home_street: 'הרצל', home_house_number: '7' });

    const rows = await detailsAudit(s.staffId);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!['before_redacted']).sort()).toEqual(['birth_date', 'email', 'gender', 'home_address']);
    expect(Object.keys(rows[0]!['after_redacted']).sort()).toEqual(['birth_date', 'email', 'gender', 'home_address']);
    expect(rows[0]).toMatchObject({ actor_role: 'vice_manager', staff: vice.staffId });
    expect(rows[0]!['before_redacted']).toMatchObject({ email: EMAIL, home_address: ADDRESS });
    expect(rows[0]!['after_redacted']).toMatchObject({ email: NEW_EMAIL, home_address: { country: 'IL', ...NEW_ADDRESS } });

    const events = await contactEvents(s.staffId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregate_kind: 'staff',
      event_kind: 'staff.contact_changed',
      payload: { staff_id: s.staffId },
      dedup_key: `staff:${s.staffId}:contact:${res.body['data']['version']}`,
      v: res.body['data']['version'],
      branch: w.b.branchId,
    });
    expect(Object.keys(events[0]!['payload'])).toEqual(['staff_id']);
  });

  it('only the email changed: the audit row names the email and not the address', async () => {
    const s = await person();
    const res = await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { email: NEW_EMAIL }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await stored(s.staffId)).toMatchObject({ email: NEW_EMAIL, ...STORED_ADDRESS });
    const [row] = await detailsAudit(s.staffId);
    expect(Object.keys(row!['after_redacted']).sort()).toEqual(['birth_date', 'email', 'gender']);
    expect(await contactEvents(s.staffId)).toHaveLength(1);
  });

  it('null clears the address', async () => {
    const s = await person();
    const a = await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { home_address: null }));
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body['data']['home_address'] ?? null).toBeNull();
    expect(await stored(s.staffId)).toMatchObject({ email: EMAIL, home_country: null, home_city_code: null, home_street: null, home_house_number: null });
    expect(await contactEvents(s.staffId)).toHaveLength(1);
  });

  it('clearing a stored email is 400 DETAILS_INCOMPLETE and nothing is written (no audit row, no outbox row, the version stays)', async () => {
    const s = await person();
    const version = await versionOf(s.staffId);
    for (const email of [null, '', '   ']) {
      expectProblem(await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { email })), 400, 'DETAILS_INCOMPLETE');
    }
    // together with a change that would otherwise save, the whole request is refused
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { email: null, home_address: NEW_ADDRESS })), 400, 'DETAILS_INCOMPLETE');
    expect(await versionOf(s.staffId)).toBe(version);
    expect(await stored(s.staffId)).toMatchObject({ email: EMAIL, ...STORED_ADDRESS });
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
    expect(await contactEvents(s.staffId)).toHaveLength(0);
  });

  it('a null email for a person with no stored email changes nothing and is 200', async () => {
    const s = await person();
    await owner`update app.staff_members set email = null where id = ${s.staffId}`;
    const version = await versionOf(s.staffId);
    const res = await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { email: null }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await versionOf(s.staffId)).toBe(version);
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
    expect(await contactEvents(s.staffId)).toHaveLength(0);
  });

  it('the same values again: 200, no new audit row, no new outbox row', async () => {
    const s = await person();
    const first = await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { email: NEW_EMAIL, home_address: NEW_ADDRESS }));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const again = await patchDetails(w.manager, 'manager', s.staffId, {
      gender: 'female',
      birth_date: BIRTH,
      expected_version: first.body['data']['version'],
      email: NEW_EMAIL,
      home_address: NEW_ADDRESS,
    });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await versionOf(s.staffId)).toBe(first.body['data']['version']);
    expect(await detailsAudit(s.staffId)).toHaveLength(1);
    expect(await contactEvents(s.staffId)).toHaveLength(1);
  });

  it('only the gender changed: no outbox row', async () => {
    const s = await person();
    const res = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'male', birth_date: BIRTH, expected_version: await versionOf(s.staffId) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await contactEvents(s.staffId)).toHaveLength(0);
  });

  it('a bad email is 400 DETAILS_INVALID, a street without a city 400 DETAILS_INCOMPLETE, an unknown city 400 DETAILS_INVALID; nothing is written', async () => {
    const s = await person();
    const version = await versionOf(s.staffId);
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { email: 'not-an-email' })), 400, 'DETAILS_INVALID');
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { home_address: { street: 'הרצל' } })), 400, 'DETAILS_INCOMPLETE');
    expectProblem(await patchDetails(w.manager, 'manager', s.staffId, await body(s.staffId, { home_address: { city_code: 999999999 } })), 400, 'DETAILS_INVALID');
    expect(await versionOf(s.staffId)).toBe(version);
    expect(await stored(s.staffId)).toMatchObject({ email: EMAIL, ...STORED_ADDRESS });
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
    expect(await contactEvents(s.staffId)).toHaveLength(0);
  });

  it('the own row with email or home_address is 403 FORBIDDEN and writes nothing; without them it still saves the gender', async () => {
    const me = await seedStaffActor(w.b, 'manager', { write: true });
    await owner`update app.staff_members set gender = 'female', birth_date = ${BIRTH}::date, email = ${EMAIL} where id = ${me.staffId!}`;
    const version = await versionOf(me.staffId!);
    expectProblem(await patchDetails(me, 'manager', me.staffId!, { gender: 'male', birth_date: BIRTH, expected_version: version, email: NEW_EMAIL }), 403, 'FORBIDDEN');
    expectProblem(await patchDetails(me, 'manager', me.staffId!, { gender: 'male', birth_date: BIRTH, expected_version: version, home_address: NEW_ADDRESS }), 403, 'FORBIDDEN');
    expect(await versionOf(me.staffId!)).toBe(version);
    expect((await stored(me.staffId!))['gender']).toBe('female');
    const ok = await patchDetails(me, 'manager', me.staffId!, { gender: 'male', birth_date: BIRTH, expected_version: version });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await stored(me.staffId!))['gender']).toBe('male');
    expect(await contactEvents(me.staffId!)).toHaveLength(0);
  });

  it('a person who outranks the actor is 403 ROLE_GRANT_FORBIDDEN and no outbox row is written', async () => {
    const senior = await seedStaffActor(w.b, 'manager', { write: true });
    await owner`update app.staff_members set gender = 'female', birth_date = ${BIRTH}::date, email = ${EMAIL} where id = ${senior.staffId!}`;
    const res = await patchDetails(vice, 'vice_manager', senior.staffId!, { gender: 'female', birth_date: BIRTH, expected_version: await versionOf(senior.staffId!), email: NEW_EMAIL });
    expectProblem(res, 403, 'ROLE_GRANT_FORBIDDEN');
    expect((await stored(senior.staffId!))['email']).toBe(EMAIL);
    expect(await contactEvents(senior.staffId!)).toHaveLength(0);
  });

  it('a fitness manager is 403 FORBIDDEN with email present, and nothing is written', async () => {
    const s = await person();
    expectProblem(await patchDetails(fitness, 'fitness_manager', s.staffId, await body(s.staffId, { email: NEW_EMAIL })), 403, 'FORBIDDEN');
    expect((await stored(s.staffId))['email']).toBe(EMAIL);
    expect(await contactEvents(s.staffId)).toHaveLength(0);
  });

  it('a stale expected_version is 409 VERSION_CONFLICT and nothing is written', async () => {
    const s = await person();
    const res = await patchDetails(w.manager, 'manager', s.staffId, { gender: 'female', birth_date: BIRTH, expected_version: (await versionOf(s.staffId)) + 3, email: NEW_EMAIL });
    expectProblem(res, 409, 'VERSION_CONFLICT');
    expect((await stored(s.staffId))['email']).toBe(EMAIL);
    expect(await detailsAudit(s.staffId)).toHaveLength(0);
    expect(await contactEvents(s.staffId)).toHaveLength(0);
  });

  it('a replay with the same idempotency key answers the same row and writes no second outbox row', async () => {
    const s = await person();
    const key = randomUUID();
    const payload = await body(s.staffId, { email: NEW_EMAIL, home_address: NEW_ADDRESS });
    const first = await patchDetails(w.manager, 'manager', s.staffId, payload, { key });
    const second = await patchDetails(w.manager, 'manager', s.staffId, payload, { key });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await contactEvents(s.staffId)).toHaveLength(1);
    expect(await detailsAudit(s.staffId)).toHaveLength(1);
  });
});
