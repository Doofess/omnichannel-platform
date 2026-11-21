import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, owner } from '../../../tests/integration/db/support/db.js';
import { nextClientNumber, randomPhone, seedAuthSession, seedAuthUser, seedBranchIn, seedStaffActor, seedVerifiedActor, type Actor, type Branch } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld } from './support/booking.js';
import { signToken, testApp, tokenFor } from './support/harness.js';

// Plan 30, Task 7 (D137, D297, D298, D306, D307): staff administration over HTTP, against the real database.

const { app, db } = testApp({ now: () => new Date('2027-01-04T10:00:00Z') });
let w: BookingWorld;
let b2: Branch;
let manager2: Actor;
let vice: Actor;
let fitness: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Opts = { branch?: Branch; key?: string };

beforeAll(async () => {
  w = await seedBookingWorld();
  b2 = await seedBranchIn(w.b.orgId);
  manager2 = await seedStaffActor(b2, 'manager', { write: true });
  vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
  fitness = await seedStaffActor(w.b, 'fitness_manager', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  opts: Opts = {},
): Promise<Res> {
  const branch = opts.branch ?? w.b;
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(`/api/v1/branches/${branch.branchId}/${path}`, {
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

const create = (actor: Actor, role: string, roles: string[], over: Record<string, unknown> = {}, opts: Opts = {}) =>
  send('POST', actor, role, 'staff', { display_name: 'New Person', phone_e164: randomPhone(), roles, ...over }, opts);
const rolesCall = (actor: Actor, role: string, id: string, body: Record<string, unknown>, opts: Opts = {}) =>
  send('POST', actor, role, `staff/${id}/roles`, { reason: 'test', ...body }, opts);
const deactivate = (actor: Actor, role: string, id: string, body: Record<string, unknown>, opts: Opts = {}) =>
  send('POST', actor, role, `staff/${id}/deactivate`, { reason: 'test', ...body }, opts);

/** Waits until some backend waits for a lock held by `holderPid`. */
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

const liveRoles = async (staffId: string, branch: Branch = w.b): Promise<string[]> =>
  (
    await owner`select role from app.staff_role_grants
      where staff_id = ${staffId} and branch_id = ${branch.branchId} and revoked_at is null order by role`
  ).map((r) => r['role'] as string);
const staffRow = async (id: string) =>
  (await owner`select state, version::int as version, account_id, phone_e164, staff_number from app.staff_members where id = ${id}`)[0]!;
const auditRows = async (staffId: string) =>
  owner`select action, subject_kind, actor_role, reason, operation_id from app.audit_log
    where subject_id = ${staffId} and subject_kind = 'staff' order by created_at, id`;
const staffCount = async (phone?: string): Promise<number> =>
  (
    phone === undefined
      ? await owner`select count(*)::int as n from app.staff_members where organization_id = ${w.b.orgId}`
      : await owner`select count(*)::int as n from app.staff_members where organization_id = ${w.b.orgId} and phone_e164 = ${phone}`
  )[0]!['n'] as number;

/** A trainer created by the manager of the world's branch; returns the response data. */
async function invitedTrainer(): Promise<Json> {
  const res = await create(w.manager, 'manager', ['trainer']);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data'];
}

describe('GET /staff', () => {
  it('a manager lists the branch staff with their staff numbers and live roles', async () => {
    const res = await send('GET', w.manager, 'manager', 'staff');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const staff = res.body['data']['staff'] as Json[];
    const mine = staff.find((s) => s['staff_id'] === w.manager.staffId);
    expect(mine).toMatchObject({ roles: ['manager'], state: 'active' });
    expect(Number.isInteger(mine?.['staff_number'])).toBe(true);
    expect(staff.some((s) => s['staff_id'] === w.trainerA.staffId)).toBe(true);
    // staff of the organization with no live grant in this branch are not listed
    expect(staff.some((s) => s['staff_id'] === manager2.staffId)).toBe(false);
    const numbers = staff.map((s) => s['staff_number'] as number);
    expect(numbers).toEqual([...numbers].sort((x, y) => x - y));
    for (const s of staff) {
      // name_he and name_en (L16) are present when the person has that name, so a row carries one or both
      expect(Object.keys(s).filter((k) => k !== 'name_he' && k !== 'name_en').sort()).toEqual(['birth_date', 'display_name', 'email', 'gender', 'home_address', 'phone_e164', 'roles', 'staff_id', 'staff_number', 'state', 'version']);
    }
  });

  it('a fitness manager, a trainer and a receptionist get 403', async () => {
    expectProblem(await send('GET', fitness, 'fitness_manager', 'staff'), 403, 'FORBIDDEN');
    expectProblem(await send('GET', w.trainerA, 'trainer', 'staff'), 403, 'FORBIDDEN');
    expectProblem(await send('GET', w.receptionist, 'receptionist', 'staff'), 403, 'FORBIDDEN');
  });

  it('a vice manager lists too', async () => {
    expect((await send('GET', vice, 'vice_manager', 'staff')).status).toBe(200);
  });

  it('roles show this branch only', async () => {
    const created = await create(manager2, 'manager', ['receptionist'], {}, { branch: b2 });
    expect(created.status).toBe(201);
    const id = created.body['data']['staff_id'] as string;
    const added = await create(w.manager, 'manager', ['trainer'], { phone_e164: created.body['data']['phone_e164'] });
    expect(added.status).toBe(200);
    const here = (await send('GET', w.manager, 'manager', 'staff')).body['data']['staff'] as Json[];
    expect(here.find((s) => s['staff_id'] === id)?.['roles']).toEqual(['trainer']);
    const there = (await send('GET', manager2, 'manager', 'staff', undefined, { branch: b2 })).body['data']['staff'] as Json[];
    expect(there.find((s) => s['staff_id'] === id)?.['roles']).toEqual(['receptionist']);
  });
});

describe('POST /staff', () => {
  it('a manager creates a trainer: 201, invited, the next staff number, a live grant, no account', async () => {
    const [top] = (await owner`select max(staff_number)::int as max from app.staff_members where organization_id = ${w.b.orgId}`) as [{ max: number }];
    const phone = randomPhone();
    const res = await create(w.manager, 'manager', ['trainer'], { phone_e164: phone, display_name: '  Tali  ' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({
      display_name: 'Tali',
      phone_e164: phone,
      state: 'invited',
      roles: ['trainer'],
      staff_number: top.max + 1,
      version: 1,
    });
    const id = res.body['data']['staff_id'] as string;
    expect((await staffRow(id))['account_id']).toBeNull();
    expect(await liveRoles(id)).toEqual(['trainer']);
    const [grant] = await owner`select can_read, can_write, granted_by_account_id from app.staff_role_grants where staff_id = ${id}`;
    expect(grant).toMatchObject({ can_read: true, can_write: true, granted_by_account_id: w.manager.accountId });
  });

  it('form_of_address in the body is 400 INVALID_REQUEST (D464) and nothing is created', async () => {
    const phone = randomPhone();
    const res = await create(w.manager, 'manager', ['trainer'], { phone_e164: phone, display_name: 'Tali', form_of_address: 'feminine' });
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(await staffCount(phone)).toBe(0);
  });

  it('several roles at once, and a duplicate role in the list is granted once', async () => {
    const res = await create(w.manager, 'manager', ['consultant', 'trainer', 'trainer']);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['roles']).toEqual(['trainer', 'consultant']);
  });

  it('the same phone in another branch of the organization adds grants and no new row (200)', async () => {
    const phone = randomPhone();
    const first = await create(manager2, 'manager', ['receptionist'], { phone_e164: phone, display_name: 'Original' }, { branch: b2 });
    expect(first.status).toBe(201);
    const id = first.body['data']['staff_id'] as string;
    const second = await create(w.manager, 'manager', ['trainer', 'consultant'], { phone_e164: phone, display_name: 'Someone Else' });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body['data']).toMatchObject({
      staff_id: id,
      display_name: 'Original',
      roles: ['trainer', 'consultant'],
      staff_number: first.body['data']['staff_number'],
    });
    expect(second.body['data']['version']).toBeGreaterThan(first.body['data']['version']);
    expect(await staffCount(phone)).toBe(1);
    expect(await liveRoles(id, w.b)).toEqual(['consultant', 'trainer']);
    expect(await liveRoles(id, b2)).toEqual(['receptionist']);
  });

  it('repeating a phone already holding the role here changes nothing (200, same version)', async () => {
    const person = await invitedTrainer();
    const again = await create(w.manager, 'manager', ['trainer'], { phone_e164: person['phone_e164'] });
    expect(again.status).toBe(200);
    expect(again.body['data']).toEqual(person);
    expect((await auditRows(person['staff_id'])).map((r) => r['action'])).toEqual(['staff.create']);
  });

  it('a disabled person with the same phone is brought back: invited without an account, active with one', async () => {
    const person = await invitedTrainer();
    const off = await deactivate(w.manager, 'manager', person['staff_id'], { expected_version: person['version'] });
    expect(off.body['data']['state']).toBe('disabled');
    const back = await create(w.manager, 'manager', ['receptionist'], { phone_e164: person['phone_e164'] });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body['data']).toMatchObject({ staff_id: person['staff_id'], state: 'invited', roles: ['receptionist'] });

    // with an account linked (operator SQL stands in for the phone-verified link of Task 8)
    const linked = await seedStaffActor(b2, 'trainer', { write: true });
    await owner`update app.staff_members set state = 'disabled' where id = ${linked.staffId!}`;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${linked.staffId!}`;
    const again = await create(w.manager, 'manager', ['consultant'], { phone_e164: linked.phone! });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body['data']).toMatchObject({ staff_id: linked.staffId, state: 'active', roles: ['consultant'] });
  });

  it('a vice manager grants vice_manager and the plain roles, but not manager', async () => {
    const ok = await create(vice, 'vice_manager', ['vice_manager']);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body['data']['roles']).toEqual(['vice_manager']);
    expect((await create(vice, 'vice_manager', ['fitness_manager', 'receptionist'])).status).toBe(201);
    const before = await staffCount();
    expectProblem(await create(vice, 'vice_manager', ['manager']), 403, 'ROLE_GRANT_FORBIDDEN');
    expect(await staffCount()).toBe(before);
  });

  it('a branch manager cannot grant manager, area_manager or chain_admin; nothing is written', async () => {
    for (const role of ['manager', 'area_manager', 'chain_admin']) {
      const phone = randomPhone();
      expectProblem(await create(w.manager, 'manager', ['trainer', role], { phone_e164: phone }), 403, 'ROLE_GRANT_FORBIDDEN');
      expect(await staffCount(phone), role).toBe(0);
    }
  });

  it('a fitness manager, trainer, consultant and receptionist get 403 FORBIDDEN', async () => {
    expectProblem(await create(fitness, 'fitness_manager', ['trainer']), 403, 'FORBIDDEN');
    expectProblem(await create(w.trainerA, 'trainer', ['trainer']), 403, 'FORBIDDEN');
    expectProblem(await create(w.consultant, 'consultant', ['trainer']), 403, 'FORBIDDEN');
    expectProblem(await create(w.receptionist, 'receptionist', ['trainer']), 403, 'FORBIDDEN');
  });

  it('validates the body: no roles, an unknown role, a bad phone, a blank name, an extra key', async () => {
    expectProblem(await create(w.manager, 'manager', []), 400, 'INVALID_REQUEST');
    expectProblem(await create(w.manager, 'manager', ['janitor']), 400, 'INVALID_REQUEST');
    expectProblem(await create(w.manager, 'manager', ['trainer'], { phone_e164: '0501234567' }), 400, 'PHONE_INVALID');
    expectProblem(await create(w.manager, 'manager', ['trainer'], { display_name: '   ' }), 400, 'INVALID_REQUEST');
    expectProblem(await create(w.manager, 'manager', ['trainer'], { account_id: randomUUID() }), 400, 'INVALID_REQUEST');
  });

  it('writes an audit row with subject_kind staff, the actor and the operation', async () => {
    const person = await invitedTrainer();
    const rows = await auditRows(person['staff_id']);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'staff.create', subject_kind: 'staff', actor_role: 'manager' });
    expect(rows[0]!['operation_id']).not.toBeNull();
  });

  it('replaying an idempotency key returns the first result, once', async () => {
    const key = randomUUID();
    const phone = randomPhone();
    const first = await create(w.manager, 'manager', ['trainer'], { phone_e164: phone }, { key });
    const second = await create(w.manager, 'manager', ['trainer'], { phone_e164: phone }, { key });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await staffCount(phone)).toBe(1);
    expect(await auditRows(first.body['data']['staff_id'])).toHaveLength(1);
    // the same key with another body is a conflict
    expectProblem(await create(w.manager, 'manager', ['consultant'], { phone_e164: phone }, { key }), 409, 'IDEMPOTENCY_CONFLICT');
  });

  it('two creates of one new phone at once: exactly one 201, the other 200 or STAFF_PHONE_TAKEN, one row', async () => {
    const phone = randomPhone();
    const results = await Promise.all([
      create(w.manager, 'manager', ['trainer'], { phone_e164: phone }),
      create(w.manager, 'manager', ['consultant'], { phone_e164: phone }),
    ]);
    expect(results.filter((r) => r.status === 201), JSON.stringify(results.map((r) => r.body))).toHaveLength(1);
    for (const r of results) {
      if (r.status !== 200 && r.status !== 201) expectProblem(r, 409, 'STAFF_PHONE_TAKEN');
    }
    expect(await staffCount(phone)).toBe(1);
  });

  it('a person who outranks the actor cannot be reached through their phone: ROLE_GRANT_FORBIDDEN', async () => {
    const mgrPhone = (await owner`select phone_e164 from app.staff_members where id = ${w.manager.staffId!}`)[0]!['phone_e164'] as string;
    expectProblem(await create(vice, 'vice_manager', ['receptionist'], { phone_e164: mgrPhone }), 403, 'ROLE_GRANT_FORBIDDEN');
    // an area manager of another branch (granted by operator SQL; the API never grants it)
    const area = await seedStaffActor(b2, 'trainer', { write: true });
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b2.orgId}, ${b2.branchId}, ${area.staffId!}, 'area_manager', true, true)`;
    expectProblem(await create(w.manager, 'manager', ['trainer'], { phone_e164: area.phone! }), 403, 'ROLE_GRANT_FORBIDDEN');
    expect(await liveRoles(area.staffId!)).toEqual([]);
  });
});

describe('POST /staff/{id}/roles', () => {
  it('adds and removes roles in one call, bumps the version once, revokes without deleting', async () => {
    const person = await invitedTrainer();
    const res = await rolesCall(w.manager, 'manager', person['staff_id'], {
      add: ['consultant', 'receptionist'],
      remove: ['trainer'],
      expected_version: person['version'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ staff_id: person['staff_id'], roles: ['consultant', 'receptionist'], state: 'invited' });
    expect(res.body['data']['version']).toBe(person['version'] + 1);
    expect(await liveRoles(person['staff_id'])).toEqual(['consultant', 'receptionist']);
    const all = await owner`select role, revoked_at from app.staff_role_grants where staff_id = ${person['staff_id']} order by role`;
    expect(all.map((r) => r['role'])).toEqual(['consultant', 'receptionist', 'trainer']);
    expect(all.find((r) => r['role'] === 'trainer')?.['revoked_at']).not.toBeNull();
    const audit = await auditRows(person['staff_id']);
    expect(audit.map((r) => r['action'])).toEqual(['staff.create', 'staff.roles']);
    expect(audit[1]).toMatchObject({ reason: 'test', actor_role: 'manager' });
  });

  it('a role removed and added again gets a new grant row', async () => {
    const person = await invitedTrainer();
    const off = await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['consultant'], remove: ['trainer'], expected_version: person['version'] });
    const on = await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['trainer'], remove: [], expected_version: off.body['data']['version'] });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body['data']['roles']).toEqual(['trainer', 'consultant']);
  });

  it('a stale expected_version is VERSION_CONFLICT and nothing changes', async () => {
    const person = await invitedTrainer();
    expectProblem(
      await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['consultant'], remove: [], expected_version: person['version'] + 5 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(await liveRoles(person['staff_id'])).toEqual(['trainer']);
    expect((await staffRow(person['staff_id']))['version']).toBe(person['version']);
  });

  it('a vice manager grants vice_manager and not manager; a branch manager grants neither manager nor area_manager', async () => {
    const person = await invitedTrainer();
    const okRes = await rolesCall(vice, 'vice_manager', person['staff_id'], { add: ['vice_manager'], remove: [], expected_version: person['version'] });
    expect(okRes.status, JSON.stringify(okRes.body)).toBe(200);
    const v = okRes.body['data']['version'] as number;
    expectProblem(await rolesCall(vice, 'vice_manager', person['staff_id'], { add: ['manager'], remove: [], expected_version: v }), 403, 'ROLE_GRANT_FORBIDDEN');
    expectProblem(await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['manager'], remove: [], expected_version: v }), 403, 'ROLE_GRANT_FORBIDDEN');
    expectProblem(await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['area_manager'], remove: [], expected_version: v }), 403, 'ROLE_GRANT_FORBIDDEN');
    expectProblem(await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['chain_admin'], remove: [], expected_version: v }), 403, 'ROLE_GRANT_FORBIDDEN');
    expect(await liveRoles(person['staff_id'])).toEqual(['trainer', 'vice_manager']);
  });

  it('a vice manager cannot remove or deactivate a branch manager', async () => {
    const sub = await seedStaffActor(w.b, 'manager', { write: true });
    const row = await staffRow(sub.staffId!);
    expectProblem(await rolesCall(vice, 'vice_manager', sub.staffId!, { add: [], remove: ['manager'], expected_version: row['version'] }), 403, 'ROLE_GRANT_FORBIDDEN');
    expectProblem(await deactivate(vice, 'vice_manager', sub.staffId!, { expected_version: row['version'] }), 403, 'ROLE_GRANT_FORBIDDEN');
    expect(await liveRoles(sub.staffId!)).toEqual(['manager']);
  });

  it('a stale expected_version is VERSION_CONFLICT even when a remove entry is above the actor', async () => {
    // The target is within reach (a trainer); the remove entry names a role above the actor that the target does not
    // hold. Version comes before the per-role ceiling, and an unheld remove entry is never ROLE_GRANT_FORBIDDEN.
    // (A target who outranks the actor is refused by the reach pre-check before the version check, by design.)
    const person = await invitedTrainer();
    expectProblem(
      await rolesCall(vice, 'vice_manager', person['staff_id'], { add: [], remove: ['manager'], expected_version: person['version'] + 5 }),
      409,
      'VERSION_CONFLICT',
    );
    expect(await liveRoles(person['staff_id'])).toEqual(['trainer']);
  });

  it('removing a role the person does not hold is a no-op: 200, no version bump, no audit row', async () => {
    const person = await invitedTrainer();
    const res = await rolesCall(vice, 'vice_manager', person['staff_id'], { add: [], remove: ['manager'], expected_version: person['version'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['version']).toBe(person['version']);
    expect(await liveRoles(person['staff_id'])).toEqual(['trainer']);
    expect((await auditRows(person['staff_id'])).map((r) => r['action'])).toEqual(['staff.create']);
  });

  it('the last manager-family role of the actor cannot be dropped: LAST_OWN_MANAGER_ROLE (a manager removing their own manager role meets the grant ceiling first)', async () => {
    const me = await seedStaffActor(w.b, 'manager', { write: true });
    const row = await staffRow(me.staffId!);
    expectProblem(await rolesCall(me, 'manager', me.staffId!, { add: [], remove: ['manager'], expected_version: row['version'] }), 403, 'ROLE_GRANT_FORBIDDEN');
    expectProblem(await deactivate(me, 'manager', me.staffId!, { expected_version: row['version'] }), 409, 'LAST_OWN_MANAGER_ROLE');
    const vm = await seedStaffActor(w.b, 'vice_manager', { write: true });
    const vrow = await staffRow(vm.staffId!);
    // adding another role in the same call does not rescue the removal of the last manager-family one
    expectProblem(
      await rolesCall(vm, 'vice_manager', vm.staffId!, { add: ['trainer'], remove: ['vice_manager'], expected_version: vrow['version'] }),
      409,
      'LAST_OWN_MANAGER_ROLE',
    );
    expect(await liveRoles(me.staffId!)).toEqual(['manager']);
    expect(await liveRoles(vm.staffId!)).toEqual(['vice_manager']);
  });

  it('a vice manager may drop their own non-manager role', async () => {
    const vm = await seedStaffActor(w.b, 'vice_manager', { write: true });
    const added = await rolesCall(vm, 'vice_manager', vm.staffId!, { add: ['trainer'], remove: [], expected_version: (await staffRow(vm.staffId!))['version'] });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    const dropped = await rolesCall(vm, 'vice_manager', vm.staffId!, { add: [], remove: ['trainer'], expected_version: added.body['data']['version'] });
    expect(dropped.status, JSON.stringify(dropped.body)).toBe(200);
    expect(dropped.body['data']['roles']).toEqual(['vice_manager']);
  });

  it('validates the body: nothing to add or remove, a role on both sides, an unknown role, no version', async () => {
    const person = await invitedTrainer();
    const v = person['version'];
    expectProblem(await rolesCall(w.manager, 'manager', person['staff_id'], { add: [], remove: [], expected_version: v }), 400, 'INVALID_REQUEST');
    expectProblem(await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['trainer'], remove: ['trainer'], expected_version: v }), 400, 'INVALID_REQUEST');
    expectProblem(await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['janitor'], remove: [], expected_version: v }), 400, 'INVALID_REQUEST');
    expectProblem(await rolesCall(w.manager, 'manager', person['staff_id'], { add: ['trainer'], remove: [] }), 400, 'INVALID_REQUEST');
  });

  it('an unknown id, and a person with live grants only in another branch, are NOT_FOUND', async () => {
    expectProblem(await rolesCall(w.manager, 'manager', randomUUID(), { add: ['trainer'], remove: [], expected_version: 1 }), 404, 'NOT_FOUND');
    const elsewhere = await create(manager2, 'manager', ['trainer'], {}, { branch: b2 });
    const id = elsewhere.body['data']['staff_id'] as string;
    expectProblem(await rolesCall(w.manager, 'manager', id, { add: ['receptionist'], remove: [], expected_version: 1 }), 404, 'NOT_FOUND');
    expect(await liveRoles(id)).toEqual([]);
  });

  it('removing the last role here disables a person with no other branch, and keeps them invited when another branch holds a role', async () => {
    const solo = await invitedTrainer();
    const off = await rolesCall(w.manager, 'manager', solo['staff_id'], { add: [], remove: ['trainer'], expected_version: solo['version'] });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body['data']).toMatchObject({ state: 'disabled', roles: [] });
    expect(off.body['data']['version']).toBe((await staffRow(solo['staff_id']))['version']);

    const both = await create(manager2, 'manager', ['receptionist'], {}, { branch: b2 });
    const joined = await create(w.manager, 'manager', ['trainer'], { phone_e164: both.body['data']['phone_e164'] });
    const left = await rolesCall(w.manager, 'manager', both.body['data']['staff_id'], { add: [], remove: ['trainer'], expected_version: joined.body['data']['version'] });
    expect(left.status, JSON.stringify(left.body)).toBe(200);
    expect(left.body['data']).toMatchObject({ state: 'invited', roles: [] });
  });

  it('reviving a disabled person waits for the phone lock without holding the staff row (issue #164)', async () => {
    const s = await seedStaffActor(w.b, 'trainer', { write: true });
    await owner`update app.staff_members set state = 'disabled' where id = ${s.staffId!}`;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId!}`;
    const version = Number((await staffRow(s.staffId!))['version']);
    const holder = connect();
    try {
      await holder`begin`;
      await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + s.phone!}, 0))`;
      const [pid] = await holder`select pg_backend_pid() as pid`;
      const call = rolesCall(w.manager, 'manager', s.staffId!, { add: ['receptionist'], remove: [], expected_version: version });
      await waitUntilBlockedBy(pid!['pid'] as number);
      expect(await staffRowFree(s.staffId!)).toBe(true);
      await holder`commit`;
      const res = await call;
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body['data']).toMatchObject({ state: 'active', roles: ['receptionist'] });
    } finally {
      await holder.end({ timeout: 5 });
    }
  });

  it("a revive whose phone became a client's while it waited answers PHONE_IS_CLIENT and changes nothing", async () => {
    const s = await seedStaffActor(w.b, 'trainer', { write: true });
    await owner`update app.staff_members set state = 'disabled' where id = ${s.staffId!}`;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId!}`;
    const before = await staffRow(s.staffId!);
    const holder = connect();
    try {
      await holder`begin`;
      await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + s.phone!}, 0))`;
      const [pid] = await holder`select pg_backend_pid() as pid`;
      const call = rolesCall(w.manager, 'manager', s.staffId!, { add: ['receptionist'], remove: [], expected_version: before['version'] });
      await waitUntilBlockedBy(pid!['pid'] as number);
      // While the revive waits, the holder makes the phone a live client's of the same organization.
      const customerId = randomUUID();
      await holder`insert into app.customers (id, organization_id, display_name) values (${customerId}, ${w.b.orgId}, ${'member-' + customerId})`;
      await holder`insert into app.customer_numbers (organization_id, customer_id, client_number)
        values (${w.b.orgId}, ${customerId}, ${nextClientNumber()})`;
      await holder`insert into app.member_records (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
        values (${randomUUID()}, ${w.b.orgId}, ${w.b.branchId}, ${customerId}, ${s.phone!}, true, 'none')`;
      await holder`commit`;
      expectProblem(await call, 409, 'PHONE_IS_CLIENT');
      expect(await staffRow(s.staffId!)).toEqual(before);
      expect(before['state']).toBe('disabled');
      expect(await liveRoles(s.staffId!)).toEqual([]);
    } finally {
      await holder.end({ timeout: 5 });
    }
  });

  it.each(['roles', 'deactivate'] as const)(
    'a phone that moved while a %s call waited is read again: the answer comes from the row as it is now, not a 503 (issue #164)',
    async (kind) => {
      const s = await seedStaffActor(w.b, 'trainer', { write: true });
      const version = Number((await staffRow(s.staffId!))['version']);
      const holder = connect();
      try {
        await holder`begin`;
        await holder`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${'phone:' + s.phone!}, 0))`;
        const [pid] = await holder`select pg_backend_pid() as pid`;
        const call =
          kind === 'roles'
            ? rolesCall(w.manager, 'manager', s.staffId!, { add: ['receptionist'], remove: [], expected_version: version })
            : deactivate(w.manager, 'manager', s.staffId!, { expected_version: version });
        await waitUntilBlockedBy(pid!['pid'] as number);
        // The ordered lock read the old phone; the phone moves before the lock is granted, so the first try ends with SQLSTATE 40001.
        await holder`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${s.staffId!}`;
        await holder`commit`;
        // The rerun locks by the new phone and finds the row's version moved with it.
        expectProblem(await call, 409, 'VERSION_CONFLICT');
      } finally {
        await holder.end({ timeout: 5 });
      }
    },
  );

  it('a fitness manager and a trainer get 403', async () => {
    const person = await invitedTrainer();
    const body = { add: ['consultant'], remove: [], expected_version: person['version'] };
    expectProblem(await rolesCall(fitness, 'fitness_manager', person['staff_id'], body), 403, 'FORBIDDEN');
    expectProblem(await rolesCall(w.trainerA, 'trainer', person['staff_id'], body), 403, 'FORBIDDEN');
  });

  it('replaying the key returns the first answer without a second change', async () => {
    const person = await invitedTrainer();
    const key = randomUUID();
    const body = { reason: 'test', add: ['consultant'], remove: [], expected_version: person['version'] };
    const first = await send('POST', w.manager, 'manager', `staff/${person['staff_id']}/roles`, body, { key });
    const second = await send('POST', w.manager, 'manager', `staff/${person['staff_id']}/roles`, body, { key });
    expect(second.status).toBe(first.status);
    expect(second.body['data']).toEqual(first.body['data']);
    expect((await staffRow(person['staff_id']))['version']).toBe(person['version'] + 1);
    expect(await auditRows(person['staff_id'])).toHaveLength(2);
  });
});

describe('POST /staff/{id}/deactivate', () => {
  it('revokes this branch only; the person is disabled only when no grant is left anywhere', async () => {
    const phone = randomPhone();
    const first = await create(manager2, 'manager', ['receptionist'], { phone_e164: phone }, { branch: b2 });
    const id = first.body['data']['staff_id'] as string;
    const joined = await create(w.manager, 'manager', ['trainer', 'consultant'], { phone_e164: phone });
    expect(joined.status).toBe(200);

    const here = await deactivate(w.manager, 'manager', id, { expected_version: joined.body['data']['version'] });
    expect(here.status, JSON.stringify(here.body)).toBe(200);
    expect(here.body['data']).toMatchObject({ staff_id: id, roles: [], state: 'invited' });
    expect(await liveRoles(id, w.b)).toEqual([]);
    expect(await liveRoles(id, b2)).toEqual(['receptionist']);
    const rows = await owner`select revoked_at from app.staff_role_grants where staff_id = ${id} and branch_id = ${w.b.branchId}`;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r['revoked_at'] !== null)).toBe(true);
    const listed = await send('GET', w.manager, 'manager', 'staff');
    expect((listed.body['data']['staff'] as Json[]).some((s) => s['staff_id'] === id)).toBe(false);

    const there = await deactivate(manager2, 'manager', id, { expected_version: here.body['data']['version'] }, { branch: b2 });
    expect(there.status, JSON.stringify(there.body)).toBe(200);
    expect(there.body['data']).toMatchObject({ state: 'disabled', roles: [] });
    expect(there.body['data']['version']).toBe((await staffRow(id))['version']);
    expect((await auditRows(id)).map((r) => r['action'])).toEqual(['staff.create', 'staff.roles', 'staff.deactivate', 'staff.deactivate']);
  });

  it('a stale expected_version is VERSION_CONFLICT', async () => {
    const person = await invitedTrainer();
    expectProblem(await deactivate(w.manager, 'manager', person['staff_id'], { expected_version: person['version'] + 1 }), 409, 'VERSION_CONFLICT');
    expect(await liveRoles(person['staff_id'])).toEqual(['trainer']);
  });

  it('future appointments of a deactivated trainer stay (D307)', async () => {
    const count = async () =>
      (
        await owner`select count(*)::int as n from app.appointments
          where provider_staff_id = ${w.trainerB.staffId!} and status = 'confirmed'`
      )[0]!['n'] as number;
    const before = await count();
    expect(before).toBeGreaterThan(0);
    const row = await staffRow(w.trainerB.staffId!);
    const res = await deactivate(w.manager, 'manager', w.trainerB.staffId!, { expected_version: row['version'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['state']).toBe('disabled');
    expect(await count()).toBe(before);
  });

  it('unknown ids are NOT_FOUND; a fitness manager gets 403', async () => {
    expectProblem(await deactivate(w.manager, 'manager', randomUUID(), { expected_version: 1 }), 404, 'NOT_FOUND');
    const person = await invitedTrainer();
    expectProblem(await deactivate(fitness, 'fitness_manager', person['staff_id'], { expected_version: person['version'] }), 403, 'FORBIDDEN');
  });

  it('a person with no live grant anywhere stays as they are', async () => {
    const person = await invitedTrainer();
    const off = await deactivate(w.manager, 'manager', person['staff_id'], { expected_version: person['version'] });
    const again = await deactivate(w.manager, 'manager', person['staff_id'], { expected_version: off.body['data']['version'] });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body['data']).toEqual(off.body['data']);
  });
});

// Plan 30, Task 8 (D306): the staff row is linked to the account that holds its phone.
describe('linking the account at create (D306)', () => {
  const meOf = async (actor: Actor): Promise<Json> => {
    const res = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${await tokenFor(actor)}` } });
    expect(res.status).toBe(200);
    return ((await res.json()) as Json)['data'];
  };

  it('a new person whose phone an account already verified is created active and linked; /me lists the role and its permissions', async () => {
    const holder = await seedVerifiedActor();
    const res = await create(w.manager, 'manager', ['trainer', 'consultant'], { phone_e164: holder.phone });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']).toMatchObject({ state: 'active', roles: ['trainer', 'consultant'] });
    const id = res.body['data']['staff_id'] as string;
    expect((await staffRow(id))['account_id']).toBe(holder.accountId);
    expect((await auditRows(id)).map((r) => r['action']).sort()).toEqual(['staff.create', 'staff.linked']);

    const branches = (await meOf(holder))['branches'] as Json[];
    const mine = branches.find((br) => br['branch_id'] === w.b.branchId);
    expect(mine).toMatchObject({ staff_id: id });
    expect([...(mine!['staff_roles'] as string[])].sort()).toEqual(['consultant', 'trainer']);
    expect((mine!['role_permissions'] as Json[]).map((r) => r['role']).sort()).toEqual(['consultant', 'trainer']);
    for (const r of mine!['role_permissions'] as Json[]) expect((r['permissions'] as string[]).length).toBeGreaterThan(0);
  });

  it('a phone nobody verified stays invited and unlinked', async () => {
    const person = await invitedTrainer();
    expect(person['state']).toBe('invited');
    expect((await staffRow(person['staff_id']))['account_id']).toBeNull();
    expect((await auditRows(person['staff_id'])).map((r) => r['action'])).toEqual(['staff.create']);
  });

  it('a person brought back from disabled is linked when an account holds the phone', async () => {
    const person = await invitedTrainer();
    const off = await deactivate(w.manager, 'manager', person['staff_id'], { expected_version: person['version'] });
    expect(off.body['data']['state']).toBe('disabled');
    const holder = await seedVerifiedActor(person['phone_e164']);
    const back = await create(w.manager, 'manager', ['receptionist'], { phone_e164: person['phone_e164'] });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body['data']).toMatchObject({ staff_id: person['staff_id'], state: 'active', roles: ['receptionist'] });
    expect((await staffRow(person['staff_id']))['account_id']).toBe(holder.accountId);
  });

  it('adding a role to a person already linked changes no link and writes no staff.linked row', async () => {
    const linked = await create(w.manager, 'manager', ['trainer'], { phone_e164: (await seedVerifiedActor()).phone });
    const id = linked.body['data']['staff_id'] as string;
    const more = await create(w.manager, 'manager', ['consultant'], { phone_e164: linked.body['data']['phone_e164'] });
    expect(more.status, JSON.stringify(more.body)).toBe(200);
    expect((await auditRows(id)).filter((r) => r['action'] === 'staff.linked')).toHaveLength(1);
  });

  it('a row of the organization linked to another account than the phone holder: 409 STAFF_PHONE_TAKEN, nothing granted', async () => {
    const phone = randomPhone();
    // the linked row records `phone`, while its own account verified another number (operator SQL)
    const owning = await seedStaffActor(b2, 'trainer', { write: true, phone: randomPhone(), staffPhone: phone });
    const holder = await seedVerifiedActor(phone);
    const before = await liveRoles(owning.staffId!);
    expectProblem(await create(w.manager, 'manager', ['consultant'], { phone_e164: phone }), 409, 'STAFF_PHONE_TAKEN');
    expect(await liveRoles(owning.staffId!)).toEqual(before);
    expect(holder.phone).toBe(phone);
    expect((await staffRow(owning.staffId!))['account_id']).toBe(owning.accountId);
  });

  it('two creates of one phone while its account verifies it concurrently never leave an unlinked row', async () => {
    const holder = await seedVerifiedActor();
    const results = await Promise.all([
      create(w.manager, 'manager', ['trainer'], { phone_e164: holder.phone }),
      create(w.manager, 'manager', ['consultant'], { phone_e164: holder.phone }),
    ]);
    for (const r of results) expect([200, 201, 409], JSON.stringify(r.body)).toContain(r.status);
    const rows = await owner`select state, account_id from app.staff_members where organization_id = ${w.b.orgId} and phone_e164 = ${holder.phone}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'active', account_id: holder.accountId });
  });
});

// Plan 30, Task 8 follow-up (D306): a phone recorded for an invited staff member links to the account that signs in with it.
describe('invited staff phones link at sign-in (D306)', () => {
  /** A person who has just signed in with the phone: the sign-in's bind, then a registered session (plan R: no attach route). */
  async function signedInWith(phone: string) {
    const userId = await seedAuthUser();
    await owner`select app.sign_in_bind(${phone}, ${userId}::uuid)`;
    const sessionId = await seedAuthSession(userId);
    await owner`select app.session_register_for(${userId}::uuid, ${sessionId}::uuid, 'code')`;
    return { userId, token: await signToken({ sub: userId, session_id: sessionId }) };
  }
  const meBranches = async (token: string): Promise<Json[]> => {
    const res = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    return ((await res.json()) as Json)['data']['branches'] as Json[];
  };

  it('a manager invites a trainer, the person signs in with the phone: the row is linked and /me lists the role', async () => {
    const person = await invitedTrainer();
    const u = await signedInWith(person['phone_e164']);

    expect(await staffRow(person['staff_id'])).toMatchObject({ state: 'active', account_id: u.userId });
    const mine = (await meBranches(u.token)).find((br) => br['branch_id'] === w.b.branchId);
    expect(mine).toMatchObject({ staff_id: person['staff_id'], staff_roles: ['trainer'] });
    expect((mine!['role_permissions'] as Json[]).map((r) => r['role'])).toEqual(['trainer']);
    expect(((mine!['role_permissions'] as Json[])[0]!['permissions'] as string[]).length).toBeGreaterThan(0);
  });

  it('a disabled row alone is not linked by a sign-in with its phone', async () => {
    const person = await invitedTrainer();
    const off = await deactivate(w.manager, 'manager', person['staff_id'], { expected_version: person['version'] });
    expect(off.body['data']['state']).toBe('disabled');
    await signedInWith(person['phone_e164']);
    expect(await staffRow(person['staff_id'])).toMatchObject({ state: 'disabled', account_id: null });
  });

  it('an invited, unlinked row grants nothing: an account that merely holds the phone has no staff role in /me', async () => {
    const person = await invitedTrainer();
    const holder = await seedVerifiedActor(person['phone_e164']); // verified by operator SQL, so nothing links it
    expect(await staffRow(person['staff_id'])).toMatchObject({ state: 'invited', account_id: null });
    const branches = await meBranches(await tokenFor(holder));
    for (const br of branches) {
      expect(br['staff_roles'] ?? []).toEqual([]);
      expect(br['role_permissions'] ?? []).toEqual([]);
    }
    expect(branches.some((br) => br['staff_id'] !== undefined && br['staff_id'] !== null)).toBe(false);
  });
});
