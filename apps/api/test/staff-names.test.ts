import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, seedBranchIn, seedStaffActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// L16 (D441, D442): the two names of a staff member over HTTP, against the real database. Adding staff takes the names,
// and PATCH staff/:id/names changes them (staff.admin, within the actor's reach and rank), with an audit row.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let b2: Branch;
let manager2: Actor;
let vice: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Opts = { branch?: Branch; key?: string };

const HE = 'טלי כהן';
const EN = 'Tali Cohen';

beforeAll(async () => {
  w = await seedBookingWorld();
  b2 = await seedBranchIn(w.b.orgId);
  manager2 = await seedStaffActor(b2, 'manager', { write: true });
  vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'POST' | 'PATCH',
  actor: Actor,
  role: string,
  path: string,
  body: Record<string, unknown>,
  opts: Opts = {},
): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${(opts.branch ?? w.b).branchId}/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'content-type': 'application/json',
      'idempotency-key': opts.key ?? randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body['code']).toBe(code);
}

const create = (actor: Actor, role: string, body: Record<string, unknown>, opts: Opts = {}) =>
  send('POST', actor, role, 'staff', { phone_e164: randomPhone(), roles: ['trainer'], ...body }, opts);
const patchNames = (actor: Actor, role: string, id: string, body: Record<string, unknown>, opts: Opts = {}) =>
  send('PATCH', actor, role, `staff/${id}/names`, body, opts);

async function trainer(names: Record<string, unknown> = { name_he: HE, name_en: EN }): Promise<Json> {
  const res = await create(w.manager, 'manager', names);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data'];
}

const storedNames = async (id: string) =>
  (await owner`select name_he, name_en, display_name from app.staff_members where id = ${id}`)[0]!;
const versionOf = async (id: string): Promise<number> =>
  Number((await owner`select version from app.staff_members where id = ${id}`)[0]!['version']);
const namesAudit = (id: string) =>
  owner`select subject_kind, actor_role, actor_staff_id::text as staff, operation_id, reason, before_redacted, after_redacted
    from app.audit_log where subject_id = ${id} and action = 'staff.names'`;

describe('adding staff with names', () => {
  it('accepts_two_names', async () => {
    const res = await create(w.manager, 'manager', { name_he: HE, name_en: EN });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ name_he: HE, name_en: EN, display_name: HE });
    expect(await storedNames(res.body['data']['staff_id'])).toMatchObject({ name_he: HE, name_en: EN, display_name: HE });
    const en = await create(w.manager, 'manager', { name_en: EN });
    expect(en.status, JSON.stringify(en.body)).toBe(201);
    expect(en.body['data']).toMatchObject({ name_en: EN, display_name: EN });
    expect(en.body['data']['name_he']).toBeUndefined();
  });

  it('legacy_display_name_placed', async () => {
    const he = await create(w.manager, 'manager', { display_name: HE });
    expect(he.status, JSON.stringify(he.body)).toBe(201);
    expect(await storedNames(he.body['data']['staff_id'])).toMatchObject({ name_he: HE, name_en: null });
    const en = await create(w.manager, 'manager', { display_name: EN });
    expect(en.status, JSON.stringify(en.body)).toBe(201);
    expect(await storedNames(en.body['data']['staff_id'])).toMatchObject({ name_he: null, name_en: EN });
  });

  it('a_wrong_script_name_is_name_invalid', async () => {
    expectProblem(await create(w.manager, 'manager', { name_he: EN }), 400, 'NAME_INVALID');
    expectProblem(await create(w.manager, 'manager', { name_en: HE }), 400, 'NAME_INVALID');
  });

  it('an existing phone keeps the stored names', async () => {
    const first = await create(manager2, 'manager', { name_he: HE, name_en: EN, roles: ['receptionist'] }, { branch: b2 });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await create(w.manager, 'manager', { name_en: 'Someone Else', phone_e164: first.body['data']['phone_e164'] });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body['data']).toMatchObject({ staff_id: first.body['data']['staff_id'], name_he: HE, name_en: EN });
    expect(await storedNames(first.body['data']['staff_id'])).toMatchObject({ name_he: HE, name_en: EN });
  });
});

// Q1 (D542, D543): first and last names in both languages; the full-name fields stay as legacy input.
const PARTS = { first_name_he: 'אנה מריה', last_name_he: 'כהן', first_name_en: 'Anna', last_name_en: 'Cohen' };
const storedParts = async (id: string) =>
  (await owner`select first_name_he, last_name_he, first_name_en, last_name_en, name_he, name_en, display_name
    from app.staff_members where id = ${id}`)[0]!;

describe('first and last names (Q1)', () => {
  it('add_staff_with_parts', async () => {
    const res = await create(w.manager, 'manager', PARTS);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ ...PARTS, name_he: 'אנה מריה כהן', name_en: 'Anna Cohen', display_name: 'אנה מריה כהן' });
    expect(await storedParts(res.body['data']['staff_id'])).toMatchObject({ ...PARTS, name_he: 'אנה מריה כהן', display_name: 'אנה מריה כהן' });
  });

  it('add_staff_one_part_is_name_invalid', async () => {
    expectProblem(await create(w.manager, 'manager', { first_name_he: 'טלי' }), 400, 'NAME_INVALID');
    expectProblem(await create(w.manager, 'manager', { first_name_en: 'Tali', last_name_en: 'כהן' }), 400, 'NAME_INVALID');
    expectProblem(await create(w.manager, 'manager', { name_en: 'Tali' }), 400, 'NAME_INVALID');
  });

  it('patch_staff_parts', async () => {
    const person = await trainer();
    const id = person['staff_id'] as string;
    const res = await patchNames(w.manager, 'manager', id, { ...PARTS, expected_version: person['version'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ ...PARTS, name_he: 'אנה מריה כהן', display_name: 'אנה מריה כהן' });
    expect(await storedParts(id)).toMatchObject({ ...PARTS, name_en: 'Anna Cohen' });
    const rows = await namesAudit(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!['before_redacted']).toEqual({ first_name_he: 'טלי', last_name_he: 'כהן', first_name_en: 'Tali', last_name_en: 'Cohen' });
    expect(rows[0]!['after_redacted']).toEqual(PARTS);
    // a half language is NAME_INVALID and changes nothing
    expectProblem(
      await patchNames(w.manager, 'manager', id, { first_name_en: 'Anna', last_name_en: null, expected_version: res.body['data']['version'] }),
      400,
      'NAME_INVALID',
    );
    expect(await storedParts(id)).toMatchObject(PARTS);
  });

  it('legacy_patch_still_works', async () => {
    const person = await trainer();
    const id = person['staff_id'] as string;
    const res = await patchNames(w.manager, 'manager', id, { name_he: 'טלי בן דוד', name_en: 'Tali Ben David', expected_version: person['version'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await storedParts(id)).toMatchObject({ first_name_he: 'טלי', last_name_he: 'בן דוד', first_name_en: 'Tali', last_name_en: 'Ben David' });
    expectProblem(await patchNames(w.manager, 'manager', id, { name_he: 'טלי', name_en: EN, expected_version: res.body['data']['version'] }), 400, 'NAME_INVALID');
  });
});

describe('PATCH staff/:id/names', () => {
  it('manager_renames_trainer', async () => {
    const person = await trainer();
    const res = await patchNames(w.manager, 'manager', person['staff_id'], { name_he: null, name_en: 'Tali C', expected_version: person['version'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ staff_id: person['staff_id'], name_en: 'Tali C', display_name: 'Tali C', roles: ['trainer'] });
    expect(res.body['data']['name_he']).toBeUndefined();
    expect(res.body['data']['version']).toBeGreaterThan(person['version']);
    expect(await storedNames(person['staff_id'])).toMatchObject({ name_he: null, name_en: 'Tali C', display_name: 'Tali C' });
    const rows = await namesAudit(person['staff_id']);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject_kind: 'staff',
      actor_role: 'manager',
      staff: w.manager.staffId,
      reason: null,
      before_redacted: { first_name_he: 'טלי', last_name_he: 'כהן', first_name_en: 'Tali', last_name_en: 'Cohen' },
      after_redacted: { first_name_he: null, last_name_he: null, first_name_en: 'Tali', last_name_en: 'C' },
    });
    expect(rows[0]!['operation_id']).not.toBeNull();
  });

  it('cannot_rename_higher_rank', async () => {
    const before = await storedNames(w.manager.staffId);
    expectProblem(
      await patchNames(vice, 'vice_manager', w.manager.staffId, {
        name_he: null,
        name_en: 'Re Named',
        expected_version: await versionOf(w.manager.staffId),
      }),
      403,
      'ROLE_GRANT_FORBIDDEN',
    );
    expect(await storedNames(w.manager.staffId)).toEqual(before);
    expect(await namesAudit(w.manager.staffId)).toHaveLength(0);
  });

  it('version_conflict', async () => {
    const person = await trainer();
    expectProblem(
      await patchNames(w.manager, 'manager', person['staff_id'], { name_he: HE, name_en: 'Other One', expected_version: person['version'] + 5 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(await storedNames(person['staff_id'])).toMatchObject({ name_he: HE, name_en: EN });
    expect(await namesAudit(person['staff_id'])).toHaveLength(0);
  });

  it('own_row_allowed', async () => {
    const me = await seedStaffActor(w.b, 'manager', { write: true });
    const v = await versionOf(me.staffId!);
    const res = await patchNames(me, 'manager', me.staffId!, { name_he: HE, name_en: EN, expected_version: v });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await storedNames(me.staffId!)).toMatchObject({ name_he: HE, name_en: EN });
    expect(await namesAudit(me.staffId!)).toHaveLength(1);
  });

  it('rejects_bad_names_and_changes_nothing_when_unchanged', async () => {
    const person = await trainer();
    const id = person['staff_id'] as string;
    expectProblem(await patchNames(w.manager, 'manager', id, { name_he: null, name_en: null, expected_version: person['version'] }), 400, 'NAME_INVALID');
    expectProblem(await patchNames(w.manager, 'manager', id, { name_he: 'Tali', name_en: EN, expected_version: person['version'] }), 400, 'NAME_INVALID');
    const same = await patchNames(w.manager, 'manager', id, { name_he: HE, name_en: EN, expected_version: person['version'] });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(await versionOf(id)).toBe(person['version']);
    expect(await namesAudit(id)).toHaveLength(0);
  });

  it('idempotent_replay', async () => {
    const person = await trainer();
    const key = randomUUID();
    const body = { name_he: HE, name_en: 'Replay Name', expected_version: person['version'] };
    const first = await patchNames(w.manager, 'manager', person['staff_id'], body, { key });
    const second = await patchNames(w.manager, 'manager', person['staff_id'], body, { key });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await namesAudit(person['staff_id'])).toHaveLength(1);
  });

  it('trainer_and_receptionist_forbidden', async () => {
    const person = await trainer();
    const body = { name_he: HE, name_en: 'No Pe', expected_version: person['version'] };
    expectProblem(await patchNames(w.trainerA, 'trainer', person['staff_id'], body), 403, 'FORBIDDEN');
    expectProblem(await patchNames(w.receptionist, 'receptionist', person['staff_id'], body), 403, 'FORBIDDEN');
  });

  it('member_role_refused', async () => {
    const person = await trainer();
    const before = await storedNames(person['staff_id']);
    const body = { name_he: HE, name_en: 'Mine Now', expected_version: person['version'] };
    // the member role lacks staff.admin, the same refusal the roles route gives it
    expectProblem(await patchNames(w.mA, 'member', person['staff_id'], body), 403, 'FORBIDDEN');
    expect(await storedNames(person['staff_id'])).toEqual(before);
    expect(await namesAudit(person['staff_id'])).toHaveLength(0);
  });

  it('staff_outside_the_branch_gets_the_not_found_of_a_missing_one', async () => {
    const other = await create(manager2, 'manager', { name_he: HE, name_en: EN, roles: ['receptionist'] }, { branch: b2 });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    const id = other.body['data']['staff_id'] as string;
    const body = { name_he: HE, name_en: 'Else Where', expected_version: other.body['data']['version'] };
    const outside = await patchNames(w.manager, 'manager', id, body);
    const missing = await patchNames(w.manager, 'manager', randomUUID(), body);
    expectProblem(outside, 404, 'NOT_FOUND');
    expect(outside.status).toBe(missing.status);
    expect(outside.body['code']).toBe(missing.body['code']);
    expect(await storedNames(id)).toMatchObject({ name_he: HE, name_en: EN });
    expect(await namesAudit(id)).toHaveLength(0);
  });
});
