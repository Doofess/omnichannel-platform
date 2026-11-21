import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { randomPhone, seedBranchIn, seedStaffActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// L16 (D441, D442): the two names of a member over HTTP, against the real database. Registration takes the names, and
// PATCH members/:id/names changes them (members.edit_names), with an audit row and the member's version.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let b2: Branch;
let manager2: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

const HE = 'דנה לוי';
const EN = 'Dana Levi';

beforeAll(async () => {
  w = await seedBookingWorld();
  b2 = await seedBranchIn(w.b.orgId);
  manager2 = await seedStaffActor(b2, 'manager', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST' | 'PATCH',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  opts: { key?: string; branch?: Branch } = {},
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

let counter = 0;
const freshNumber = (): string => String(30000 + counter++);

const register = (actor: Actor, role: string, body: Record<string, unknown>): Promise<Res> =>
  send('POST', actor, role, 'members', { phone_e164: randomPhone(), client_number: freshNumber(), ...body });
const patchNames = (actor: Actor, role: string, id: string, body: Record<string, unknown>, opts: { key?: string; branch?: Branch } = {}) =>
  send('PATCH', actor, role, `members/${id}/names`, body, opts);

type Registered = { id: string; version: number };
async function registered(names: Record<string, unknown> = { name_he: HE, name_en: EN }): Promise<Registered> {
  const res = await register(w.receptionist, 'receptionist', names);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body['data']['id'], version: res.body['data']['version'] };
}

const storedNames = async (memberId: string) =>
  (
    await owner`select c.name_he, c.name_en, c.display_name from app.customers c
      join app.member_records m on m.customer_id = c.id where m.id = ${memberId}`
  )[0]!;
const versionOf = async (memberId: string): Promise<number> =>
  Number((await owner`select version from app.member_records where id = ${memberId}`)[0]!['version']);
const namesAudit = (memberId: string) =>
  owner`select actor_role, actor_staff_id::text as staff, operation_id, reason, before_redacted, after_redacted
    from app.audit_log where subject_id = ${memberId} and action = 'member.names'`;

describe('registering a member with names', () => {
  it('accepts_two_names', async () => {
    const res = await register(w.receptionist, 'receptionist', { name_he: HE, name_en: EN });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ name_he: HE, name_en: EN, display_name: HE });
    expect(await storedNames(res.body['data']['id'])).toMatchObject({ name_he: HE, name_en: EN, display_name: HE });
    // only the English name: it is the shown one
    const en = await register(w.manager, 'manager', { name_en: EN });
    expect(en.status, JSON.stringify(en.body)).toBe(201);
    expect(en.body['data']).toMatchObject({ name_en: EN, display_name: EN });
    expect(en.body['data']['name_he']).toBeUndefined();
  });

  it('legacy_display_name_placed', async () => {
    const he = await register(w.receptionist, 'receptionist', { display_name: HE });
    expect(he.status, JSON.stringify(he.body)).toBe(201);
    expect(await storedNames(he.body['data']['id'])).toMatchObject({ name_he: HE, name_en: null });
    const en = await register(w.receptionist, 'receptionist', { display_name: EN });
    expect(en.status, JSON.stringify(en.body)).toBe(201);
    expect(await storedNames(en.body['data']['id'])).toMatchObject({ name_he: null, name_en: EN });
    // the new fields win over display_name
    const both = await register(w.receptionist, 'receptionist', { display_name: 'Ignored', name_he: HE });
    expect(both.status, JSON.stringify(both.body)).toBe(201);
    expect(await storedNames(both.body['data']['id'])).toMatchObject({ name_he: HE, name_en: null });
  });

  it('missing_both_registers_a_nameless_member_and_a_wrong_script_is_name_invalid', async () => {
    // D466: a create may carry no name at all (the fields left out)
    const res = await register(w.receptionist, 'receptionist', {});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['name_he']).toBeUndefined();
    expect(res.body['data']['name_en']).toBeUndefined();
    expect(await storedNames(res.body['data']['id'])).toMatchObject({ name_he: null, name_en: null });
    // a name field that is sent but blank is still a field error of the body schema, as a blank display_name is
    expectProblem(await register(w.receptionist, 'receptionist', { name_he: '   ', name_en: '  ' }), 400, 'INVALID_REQUEST');
    // a name in the wrong script is NAME_INVALID, and it comes before the client number is looked at
    expectProblem(await register(w.receptionist, 'receptionist', { name_he: EN }), 400, 'NAME_INVALID');
    expectProblem(await register(w.receptionist, 'receptionist', { name_en: HE, client_number: '12' }), 400, 'NAME_INVALID');
    expectProblem(await register(w.receptionist, 'receptionist', { name_en: EN, client_number: '12' }), 400, 'CLIENT_NUMBER_INVALID');
  });
});

describe('PATCH members/:id/names', () => {
  it('manager_sets_english_name', async () => {
    const m = await registered({ name_he: HE });
    const res = await patchNames(w.manager, 'manager', m.id, { name_he: HE, name_en: EN, expected_member_version: m.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id: m.id, name_he: HE, name_en: EN, display_name: HE });
    expect(res.body['data']['version']).toBeGreaterThan(m.version);
    expect(await storedNames(m.id)).toMatchObject({ name_he: HE, name_en: EN });
    // every staff role that registers may edit names
    const byTrainer = await patchNames(w.trainerA, 'trainer', w.mA.memberId, {
      name_he: null,
      name_en: 'Trainer Edit',
      expected_member_version: await versionOf(w.mA.memberId),
    });
    expect(byTrainer.status, JSON.stringify(byTrainer.body)).toBe(200);
  });

  it('clears_one_name_keeps_other', async () => {
    const m = await registered();
    const res = await patchNames(w.receptionist, 'receptionist', m.id, { name_he: null, name_en: EN, expected_member_version: m.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ name_en: EN, display_name: EN });
    expect(res.body['data']['name_he']).toBeUndefined();
    expect(await storedNames(m.id)).toMatchObject({ name_he: null, name_en: EN, display_name: EN });
  });

  it('rejects_clearing_both', async () => {
    const m = await registered();
    expectProblem(
      await patchNames(w.manager, 'manager', m.id, { name_he: null, name_en: null, expected_member_version: m.version }),
      400,
      'NAME_INVALID',
    );
    expectProblem(
      await patchNames(w.manager, 'manager', m.id, { name_he: ' ', name_en: '', expected_member_version: m.version }),
      400,
      'NAME_INVALID',
    );
    expect(await storedNames(m.id)).toMatchObject({ name_he: HE, name_en: EN });
    expect(await versionOf(m.id)).toBe(m.version);
  });

  it('latin_in_hebrew_field_is_name_invalid', async () => {
    const m = await registered();
    expectProblem(await patchNames(w.manager, 'manager', m.id, { name_he: 'Dana', name_en: EN, expected_member_version: m.version }), 400, 'NAME_INVALID');
    expectProblem(await patchNames(w.manager, 'manager', m.id, { name_he: HE, name_en: 'דנה', expected_member_version: m.version }), 400, 'NAME_INVALID');
    expectProblem(await patchNames(w.manager, 'manager', m.id, { name_he: 'x'.repeat(121), name_en: EN, expected_member_version: m.version }), 400, 'NAME_INVALID');
    expect(await namesAudit(m.id)).toHaveLength(0);
  });

  it('unchanged_field_skips_the_letter_rule', async () => {
    // an old mixed-script name moved into the Hebrew field by the backfill
    const m = await registered({ display_name: 'Moshe כהן' }); // the legacy field places it by its letters, unchecked
    expect(await storedNames(m.id)).toMatchObject({ name_he: 'Moshe כהן', name_en: null });
    const res = await patchNames(w.manager, 'manager', m.id, { name_he: 'Moshe כהן', name_en: 'Moshe Cohen', expected_member_version: m.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await storedNames(m.id)).toMatchObject({ name_he: 'Moshe כהן', name_en: 'Moshe Cohen' });
    // changing it is checked again
    const again = await patchNames(w.manager, 'manager', m.id, { name_he: 'Moshe Cohen', name_en: 'Moshe Cohen', expected_member_version: res.body['data']['version'] });
    expectProblem(again, 400, 'NAME_INVALID');
  });

  it('version_conflict', async () => {
    const m = await registered();
    expectProblem(
      await patchNames(w.manager, 'manager', m.id, { name_he: HE, name_en: 'Other Name', expected_member_version: m.version + 5 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(await storedNames(m.id)).toMatchObject({ name_he: HE, name_en: EN });
    // the audit row of a failed write is rolled back with it: none was left behind
    expect(await namesAudit(m.id)).toHaveLength(0);
    expect(await versionOf(m.id)).toBe(m.version);
  });

  it('same_values_no_audit', async () => {
    const m = await registered();
    const res = await patchNames(w.manager, 'manager', m.id, { name_he: ` ${HE} `, name_en: EN, expected_member_version: m.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['version']).toBe(m.version);
    expect(await versionOf(m.id)).toBe(m.version);
    expect(await namesAudit(m.id)).toHaveLength(0);
  });

  it('writes_audit', async () => {
    const m = await registered();
    const res = await patchNames(w.manager, 'manager', m.id, { name_he: HE, name_en: 'Dana L', expected_member_version: m.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = await namesAudit(m.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_role: 'manager',
      staff: w.manager.staffId,
      reason: null,
      before_redacted: { name_he: HE, name_en: EN },
      after_redacted: { name_he: HE, name_en: 'Dana L' },
    });
    expect(rows[0]!['operation_id']).not.toBeNull();
  });

  it('idempotent_replay', async () => {
    const m = await registered();
    const key = randomUUID();
    const body = { name_he: HE, name_en: 'Replay Name', expected_member_version: m.version };
    const first = await patchNames(w.manager, 'manager', m.id, body, { key });
    const second = await patchNames(w.manager, 'manager', m.id, body, { key });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await namesAudit(m.id)).toHaveLength(1);
    expect(await versionOf(m.id)).toBe(first.body['data']['version']);
  });

  it('trainer_gets_not_found_for_other_members', async () => {
    const before = await storedNames(w.mB.memberId);
    const res = await patchNames(w.trainerA, 'trainer', w.mB.memberId, {
      name_he: null,
      name_en: 'Not Mine',
      expected_member_version: await versionOf(w.mB.memberId),
    });
    expectProblem(res, 404, 'NOT_FOUND');
    expect(await storedNames(w.mB.memberId)).toEqual(before);
  });

  it('member_role_forbidden', async () => {
    const m = await registered();
    expectProblem(
      await patchNames(w.mA, 'member', m.id, { name_he: HE, name_en: 'Mine Now', expected_member_version: m.version }),
      403,
      'STAFF_GRANT_REQUIRED', // as updateClientNumber: a member acting as member has no staff grant
    );
    expect(await namesAudit(m.id)).toHaveLength(0);
  });

  it('other_branch_manager_gets_the_not_found_of_a_missing_member', async () => {
    const m = await registered();
    const body = { name_he: HE, name_en: 'Elsewhere', expected_member_version: m.version };
    const elsewhere = await patchNames(manager2, 'manager', m.id, body, { branch: b2 });
    const missing = await patchNames(manager2, 'manager', randomUUID(), body, { branch: b2 });
    expectProblem(elsewhere, 404, 'NOT_FOUND');
    expect(elsewhere.status).toBe(missing.status);
    expect(elsewhere.body['code']).toBe(missing.body['code']);
    expect(await storedNames(m.id)).toMatchObject({ name_he: HE, name_en: EN });
    expect(await namesAudit(m.id)).toHaveLength(0);
  });
});
