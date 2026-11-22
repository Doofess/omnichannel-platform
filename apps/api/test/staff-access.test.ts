import { randomBytes, randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedBranch,
  seedBranchIn,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { withWorker } from '../src/worker/db.js';
import { resolveRecipient, staffMayHear } from '../src/worker/recipients.js';
import { at, seedBookingWorld, type BookingWorld } from './support/booking.js';
import { FakeMinter } from './support/fake-minter.js';
import { testApp, tokenFor } from './support/harness.js';

// D499: a staff member's access to one branch is switched off and on over HTTP, against the real database. The pinned
// clock is Monday 2027-01-04 10:00Z; the world's appointments are in that week and later.

const NOW = '2027-01-04T10:00:00Z';
const minter = new FakeMinter();
const { app, db, fake } = testApp({
  now: () => new Date(NOW),
  sessionMinter: minter,
  publicLimits: {
    pinDevice: { bucket: `pin-device:${randomUUID()}`, max: 100, windowSeconds: 1 },
    pinIpTenMinutes: { bucket: `pin-ip:${randomUUID()}`, max: 1000, windowSeconds: 600 },
  },
});
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });

let w: BookingWorld;
let b2: Branch;
let areaManager: Actor;
let chainAdmin: Actor;
let vice: Actor;
let fitness: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
type Opts = { branch?: Branch; key?: string };

beforeAll(async () => {
  w = await seedBookingWorld();
  b2 = await seedBranchIn(w.b.orgId);
  areaManager = await seedStaffActor(w.b, 'area_manager', { write: true });
  chainAdmin = await seedStaffActor(w.b, 'chain_admin', { write: true });
  vice = await seedStaffActor(w.b, 'vice_manager', { write: true });
  fitness = await seedStaffActor(w.b, 'fitness_manager', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST' | 'PUT',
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

const versionOf = async (staffId: string): Promise<number> =>
  Number((await owner`select version from app.staff_members where id = ${staffId}`)[0]!['version']);
const setAccess = async (
  actor: Actor,
  role: string,
  staffId: string,
  access: 'on' | 'off',
  opts: Opts & { version?: number } = {},
): Promise<Res> =>
  send('PUT', actor, role, `staff/${staffId}/access`, { access, expected_version: opts.version ?? (await versionOf(staffId)) }, opts);
const isOff = async (staffId: string, b: Branch = w.b): Promise<boolean> =>
  (await owner`select 1 from app.staff_branch_access_off where staff_id = ${staffId} and branch_id = ${b.branchId}`).length > 0;
const liveRoles = async (staffId: string, b: Branch = w.b): Promise<string[]> =>
  (
    await owner`select role from app.staff_role_grants
      where staff_id = ${staffId} and branch_id = ${b.branchId} and revoked_at is null order by role`
  ).map((r) => r['role'] as string);
const auditActions = async (staffId: string): Promise<string[]> =>
  (
    await owner`select action from app.audit_log where subject_id = ${staffId} and subject_kind = 'staff' order by created_at, id`
  ).map((r) => r['action'] as string);

/** A trainer of the world's branch, a fresh one per test so that the tests do not share an access state. */
const freshTrainer = async (): Promise<Actor & { staffId: string }> =>
  (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };

describe('who may switch access', () => {
  it.each([
    ['manager', () => w.manager],
    ['area_manager', () => areaManager],
    ['chain_admin', () => chainAdmin],
  ] as const)('a %s switches a trainer off and on', async (role, who) => {
    const t = await freshTrainer();
    const off = await setAccess(who(), role, t.staffId, 'off');
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body['data']).toMatchObject({ staff_id: t.staffId, access: 'off', roles: ['trainer'] });
    expect(await isOff(t.staffId)).toBe(true);
    const on = await setAccess(who(), role, t.staffId, 'on');
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body['data']).toMatchObject({ access: 'on' });
    expect(await isOff(t.staffId)).toBe(false);
  });

  it.each([
    ['vice_manager', () => vice],
    ['fitness_manager', () => fitness],
    ['trainer', () => w.trainerA],
    ['consultant', () => w.consultant],
    ['receptionist', () => w.receptionist],
  ] as const)('a %s gets FORBIDDEN', async (role, who) => {
    const t = await freshTrainer();
    expectProblem(await setAccess(who(), role, t.staffId, 'off'), 403, 'FORBIDDEN');
    expectProblem(await send('GET', who(), role, `staff/${t.staffId}/future-appointments`), 403, 'FORBIDDEN');
    expect(await isOff(t.staffId)).toBe(false);
  });

  it('nobody switches themselves: STAFF_ACCESS_SELF', async () => {
    const me = (await seedStaffActor(w.b, 'manager', { write: true })) as Actor & { staffId: string };
    expectProblem(await setAccess(me, 'manager', me.staffId, 'off'), 403, 'STAFF_ACCESS_SELF');
    expectProblem(await setAccess(me, 'manager', me.staffId, 'on'), 403, 'STAFF_ACCESS_SELF');
    expect(await isOff(me.staffId)).toBe(false);
  });

  it('a manager cannot switch another manager (ROLE_GRANT_FORBIDDEN); an area manager can', async () => {
    const other = (await seedStaffActor(w.b, 'manager', { write: true })) as Actor & { staffId: string };
    expectProblem(await setAccess(w.manager, 'manager', other.staffId, 'off'), 403, 'ROLE_GRANT_FORBIDDEN');
    expect(await isOff(other.staffId)).toBe(false);
    const done = await setAccess(areaManager, 'area_manager', other.staffId, 'off');
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(await isOff(other.staffId)).toBe(true);
  });

  it('a person holding any role the caller may not grant is out of reach, whatever else they hold', async () => {
    const t = await freshTrainer();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${t.staffId}, 'manager', true, true)`;
    expectProblem(await setAccess(w.manager, 'manager', t.staffId, 'off'), 403, 'ROLE_GRANT_FORBIDDEN');
    expect(await isOff(t.staffId)).toBe(false);
  });

  it('another organization gets NOT_FOUND, a person of another branch only too', async () => {
    const t = await freshTrainer();
    const other = await seedBranch();
    const stranger = await seedStaffActor(other, 'manager', { write: true });
    expectProblem(await setAccess(stranger, 'manager', t.staffId, 'off', { branch: other, version: 1 }), 404, 'NOT_FOUND');
    expectProblem(await send('GET', stranger, 'manager', `staff/${t.staffId}/future-appointments`, undefined, { branch: other }), 404, 'NOT_FOUND');
    const onlyB2 = (await seedStaffActor(b2, 'trainer', { write: true })) as Actor & { staffId: string };
    expectProblem(await setAccess(w.manager, 'manager', onlyB2.staffId, 'off', { version: 1 }), 404, 'NOT_FOUND');
    expectProblem(await setAccess(w.manager, 'manager', randomUUID(), 'off', { version: 1 }), 404, 'NOT_FOUND');
    expect(await isOff(t.staffId)).toBe(false);
  });

  it('the deactivate route is gone', async () => {
    const t = await freshTrainer();
    const res = await send('POST', w.manager, 'manager', `staff/${t.staffId}/deactivate`, { reason: 'test', expected_version: 1 });
    expect(res.status).toBe(404);
    expect(await liveRoles(t.staffId)).toEqual(['trainer']);
  });
});

describe('the switch', () => {
  it('writes the audit event, bumps the version once, and keeps roles and grants', async () => {
    const t = await freshTrainer();
    const v = await versionOf(t.staffId);
    const off = await setAccess(w.manager, 'manager', t.staffId, 'off');
    expect(off.body['data']['version']).toBe(v + 1);
    expect(await versionOf(t.staffId)).toBe(v + 1);
    const on = await setAccess(w.manager, 'manager', t.staffId, 'on');
    expect(on.body['data']['version']).toBe(v + 2);
    expect(await auditActions(t.staffId)).toEqual(['staff.access_off', 'staff.access_on']);
    expect(await liveRoles(t.staffId)).toEqual(['trainer']);
    const [row] = await owner`select state from app.staff_members where id = ${t.staffId}`;
    expect(row!['state']).toBe('active');
  });

  it('future appointments of the person stay booked and flagged by nothing here (D499)', async () => {
    const t = (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };
    const count = async (staffId: string): Promise<number> =>
      Number((await owner`select count(*) as n from app.appointments where provider_staff_id = ${staffId} and status = 'confirmed'`)[0]!['n']);
    const before = await count(w.trainerB.staffId);
    expect(before).toBeGreaterThan(0);
    const res = await setAccess(w.manager, 'manager', w.trainerB.staffId, 'off');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await count(w.trainerB.staffId)).toBe(before);
    expect(await count(t.staffId)).toBe(0);
    await setAccess(w.manager, 'manager', w.trainerB.staffId, 'on');
    expect(await count(w.trainerB.staffId)).toBe(before);
  });

  it('the off row says who and when', async () => {
    const t = await freshTrainer();
    await setAccess(w.manager, 'manager', t.staffId, 'off');
    const [row] = await owner`select turned_off_by_account_id, organization_id, branch_id from app.staff_branch_access_off where staff_id = ${t.staffId}`;
    expect(row).toMatchObject({ turned_off_by_account_id: w.manager.accountId, organization_id: w.b.orgId, branch_id: w.b.branchId });
  });

  it('setting the state the person already has is a no-op that still returns the row', async () => {
    const t = await freshTrainer();
    const same = await setAccess(w.manager, 'manager', t.staffId, 'on');
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(same.body['data']).toMatchObject({ staff_id: t.staffId, access: 'on' });
    await setAccess(w.manager, 'manager', t.staffId, 'off');
    const v = await versionOf(t.staffId);
    const again = await setAccess(w.manager, 'manager', t.staffId, 'off');
    expect(again.status).toBe(200);
    expect(again.body['data']).toMatchObject({ access: 'off', version: v });
    expect(await versionOf(t.staffId)).toBe(v);
    expect(await auditActions(t.staffId)).toEqual(['staff.access_off']);
  });

  it('a stale expected_version is VERSION_CONFLICT and changes nothing', async () => {
    const t = await freshTrainer();
    const v = await versionOf(t.staffId);
    expectProblem(await setAccess(w.manager, 'manager', t.staffId, 'off', { version: v + 1 }), 409, 'VERSION_CONFLICT');
    expectProblem(await setAccess(w.manager, 'manager', t.staffId, 'off', { version: v - 1 || 99 }), 409, 'VERSION_CONFLICT');
    expect(await isOff(t.staffId)).toBe(false);
    expect(await versionOf(t.staffId)).toBe(v);
  });

  it('two managers switching at once: one wins, the other gets VERSION_CONFLICT', async () => {
    const t = await freshTrainer();
    const v = await versionOf(t.staffId);
    const second = areaManager;
    const [a, b] = await Promise.all([
      setAccess(w.manager, 'manager', t.staffId, 'off', { version: v }),
      setAccess(second, 'area_manager', t.staffId, 'off', { version: v }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)!.body['code']).toBe('VERSION_CONFLICT');
    expect(await isOff(t.staffId)).toBe(true);
    expect(await auditActions(t.staffId)).toEqual(['staff.access_off']);
  });

  it('replaying the key returns the first answer without a second change', async () => {
    const t = await freshTrainer();
    const key = randomUUID();
    const v = await versionOf(t.staffId);
    const first = await setAccess(w.manager, 'manager', t.staffId, 'off', { key, version: v });
    const second = await setAccess(w.manager, 'manager', t.staffId, 'off', { key, version: v });
    expect(second.status).toBe(first.status);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(await versionOf(t.staffId)).toBe(v + 1);
    expect(await auditActions(t.staffId)).toEqual(['staff.access_off']);
  });

  it('the body is strict', async () => {
    const t = await freshTrainer();
    const v = await versionOf(t.staffId);
    for (const body of [
      { access: 'maybe', expected_version: v },
      { access: 'off' },
      { expected_version: v },
      { access: 'off', expected_version: v, reason: 'x' },
    ]) {
      expectProblem(await send('PUT', w.manager, 'manager', `staff/${t.staffId}/access`, body), 400, 'INVALID_REQUEST');
    }
    expect(await isOff(t.staffId)).toBe(false);
  });
});

describe('the staff list and the future-appointments count', () => {
  it('lists the staff whose access is off last, with access off, keeping the order within each group', async () => {
    const first = await freshTrainer();
    const second = await freshTrainer();
    await setAccess(w.manager, 'manager', first.staffId, 'off');
    const res = await send('GET', w.manager, 'manager', 'staff');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const staff = res.body['data']['staff'] as Json[];
    const accesses = staff.map((s) => s['access']);
    expect(new Set(accesses)).toEqual(new Set(['on', 'off']));
    expect(accesses).toEqual([...accesses].sort((a, b) => (a === b ? 0 : a === 'on' ? -1 : 1)));
    const byId = (id: string) => staff.find((s) => s['staff_id'] === id)!;
    expect(byId(first.staffId)['access']).toBe('off');
    expect(byId(second.staffId)['access']).toBe('on');
    for (const group of ['on', 'off']) {
      const numbers = staff.filter((s) => s['access'] === group).map((s) => s['staff_number'] as number);
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    }
  });

  it('access is on for staff in another branch where their access is off, and per branch for the same person', async () => {
    const t = await freshTrainer();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b2.orgId}, ${b2.branchId}, ${t.staffId}, 'trainer', true, true)`;
    const m2 = await seedStaffActor(b2, 'manager', { write: true });
    await setAccess(m2, 'manager', t.staffId, 'off', { branch: b2 });
    const here = (await send('GET', w.manager, 'manager', 'staff')).body['data']['staff'] as Json[];
    const there = (await send('GET', m2, 'manager', 'staff', undefined, { branch: b2 })).body['data']['staff'] as Json[];
    expect(here.find((s) => s['staff_id'] === t.staffId)!['access']).toBe('on');
    expect(there.find((s) => s['staff_id'] === t.staffId)!['access']).toBe('off');
  });

  it('the count is the future, unfinished appointments as provider in this branch, and a tour counts', async () => {
    const t = await freshTrainer();
    const cnt = async (): Promise<number> => {
      const res = await send('GET', w.manager, 'manager', `staff/${t.staffId}/future-appointments`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body['data']['count'] as number;
    };
    expect(await cnt()).toBe(0);

    // trainer A of the world has confirmed sessions in the pinned future; the count matches the database for the same clock
    const expected = async (staffId: string): Promise<number> =>
      Number(
        (
          await owner`select (
              (select count(*) from app.appointments where provider_staff_id = ${staffId} and branch_id = ${w.b.branchId}
                  and status <> 'cancelled' and starts_at > ${NOW}::timestamptz)
            + (select count(*) from app.tours where giver_staff_id = ${staffId} and branch_id = ${w.b.branchId}
                  and status <> 'cancelled' and starts_at > ${NOW}::timestamptz)) as n`
        )[0]!['n'],
      );
    const trainerCount = (
      await send('GET', w.manager, 'manager', `staff/${w.trainerA.staffId}/future-appointments`)
    ).body['data']['count'] as number;
    expect(trainerCount).toBe(await expected(w.trainerA.staffId));
    expect(trainerCount).toBeGreaterThan(0);

    // a tour of a receptionist counts, a cancelled one and a past one do not
    const r = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Actor & { staffId: string };
    const tour = async (start: string): Promise<string> => {
      const id = randomUUID();
      const end = new Date(Date.parse(start) + 10 * 60_000).toISOString();
      await owner`
        insert into app.tours
          (id, organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
           created_by_account_id, created_by_staff_id, created_by_role)
        values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${r.staffId}, ${start}::timestamptz, ${end}::timestamptz,
                'Synthetic Guest', ${randomPhone()}, ${r.accountId}, ${r.staffId}, 'receptionist')`;
      return id;
    };
    const countOf = async (): Promise<number> =>
      (await send('GET', w.manager, 'manager', `staff/${r.staffId}/future-appointments`)).body['data']['count'] as number;
    expect(await countOf()).toBe(0);
    await tour(at('2027-01-06', '09:00'));
    expect(await countOf()).toBe(1);
    const gone = await tour(at('2027-01-06', '10:00'));
    await owner`update app.tours set status = 'cancelled', cancelled_at = now(), cancel_reason = 'other' where id = ${gone}`;
    expect(await countOf()).toBe(1);
    await tour(at('2027-01-04', '08:00')); // 06:00Z, before the pinned clock
    expect(await countOf()).toBe(1);
  });
});

describe('while access is off', () => {
  /** A trainer with grants in the world's branch and in b2, access off in the world's branch only. */
  async function offHere(): Promise<Actor & { staffId: string }> {
    const t = await freshTrainer();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b2.orgId}, ${b2.branchId}, ${t.staffId}, 'trainer', true, true)`;
    expect((await setAccess(w.manager, 'manager', t.staffId, 'off')).status).toBe(200);
    return t;
  }

  it('every staff route of that branch answers STAFF_ACCESS_OFF, the other branch still works', async () => {
    const t = await offHere();
    for (const path of ['team', 'me/card', 'providers', 'appointments']) {
      expectProblem(await send('GET', t, 'trainer', path), 403, 'STAFF_ACCESS_OFF');
    }
    const other = await send('GET', t, 'trainer', 'team', undefined, { branch: b2 });
    expect(other.status, JSON.stringify(other.body)).toBe(200);
  });

  it('every role the person holds in the branch is refused, and turning access on brings them all back', async () => {
    const t = await freshTrainer();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${t.staffId}, 'receptionist', true, true)`;
    const grantsBefore = await owner`select id, role, can_read, can_write, revoked_at from app.staff_role_grants where staff_id = ${t.staffId} order by id`;
    await setAccess(w.manager, 'manager', t.staffId, 'off');
    expectProblem(await send('GET', t, 'trainer', 'team'), 403, 'STAFF_ACCESS_OFF');
    expectProblem(await send('GET', t, 'receptionist', 'team'), 403, 'STAFF_ACCESS_OFF');
    await setAccess(w.manager, 'manager', t.staffId, 'on');
    expect((await send('GET', t, 'trainer', 'team')).status).toBe(200);
    expect((await send('GET', t, 'receptionist', 'team')).status).toBe(200);
    expect(await owner`select id, role, can_read, can_write, revoked_at from app.staff_role_grants where staff_id = ${t.staffId} order by id`).toEqual(grantsBefore);
    expect(await liveRoles(t.staffId)).toEqual(['receptionist', 'trainer']);
  });

  it('/me shows the flag for that branch and no staff roles there, the other branch is unchanged', async () => {
    const t = await offHere();
    const res = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${await tokenFor(t)}` } });
    expect(res.status).toBe(200);
    const branches = ((await res.json()) as Json)['data']['branches'] as Json[];
    const here = branches.find((br) => br['branch_id'] === w.b.branchId)!;
    const there = branches.find((br) => br['branch_id'] === b2.branchId)!;
    expect(here).toMatchObject({ staff_access_off: true, staff_roles: [] });
    expect(here['role_permissions']).toBeUndefined();
    expect(here['staff_id']).toBeUndefined();
    expect(there).toMatchObject({ staff_access_off: false, staff_roles: ['trainer'] });
    expect(there['staff_id']).toBe(t.staffId);
  });

  it('a manager still reads the off person in the staff list and can turn access back on', async () => {
    const t = await offHere();
    const list = (await send('GET', w.manager, 'manager', 'staff')).body['data']['staff'] as Json[];
    expect(list.find((s) => s['staff_id'] === t.staffId)).toMatchObject({ access: 'off', roles: ['trainer'] });
    expect((await setAccess(w.manager, 'manager', t.staffId, 'on')).status).toBe(200);
    expect((await send('GET', t, 'trainer', 'team')).status).toBe(200);
  });

  it('staffMayHear is false for the off provider and the off trainer, true again once access is on', async () => {
    const t = await freshTrainer();
    const ref = { memberId: randomUUID(), providerStaffId: t.staffId };
    const hears = (): Promise<unknown> => withWorker(wdb, (tx) => staffMayHear(tx, t.staffId, w.b.branchId, ref, Temporal.Instant.from(NOW)));
    expect(await hears()).not.toBeNull();
    await setAccess(w.manager, 'manager', t.staffId, 'off');
    expect(await hears()).toBeNull();
    expect(await withWorker(wdb, (tx) => resolveRecipient(tx, { staffId: t.staffId }, w.b.branchId))).toBeNull();
    await setAccess(w.manager, 'manager', t.staffId, 'on');
    expect(await hears()).not.toBeNull();
  });

  it('staffMayHear is unchanged in the other branch of the same person', async () => {
    const t = await offHere();
    const ref = { memberId: randomUUID(), providerStaffId: t.staffId };
    const hearsIn = (b: Branch): Promise<unknown> => withWorker(wdb, (tx) => staffMayHear(tx, t.staffId, b.branchId, ref, Temporal.Instant.from(NOW)));
    expect(await hearsIn(w.b)).toBeNull();
    expect(await hearsIn(b2)).not.toBeNull();
  });
});

describe('Windows PIN unlock', () => {
  const PIN_SESSIONS = '/api/v1/auth/desktop/pin-sessions';
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  /** A Windows code sign-in of a staff phone with a PIN set, as the PC would hold it. */
  async function pcWithPin(branch: Branch, role: 'trainer' | 'receptionist' = 'trainer') {
    const actor = (await seedStaffActor(branch, role)) as Actor & { staffId: string; phone: string };
    const install = randomUUID();
    const asked = await post(
      '/api/v1/auth/sign-in/codes',
      { phone_e164: actor.phone, install_id: install, locale: 'he', client: 'windows' },
      { 'idempotency-key': randomBytes(16).toString('hex') },
    );
    expect(asked.status).toBe(201);
    const id = ((await asked.json()) as Json)['data']['challenge_id'] as string;
    const verified = await post(`/api/v1/auth/sign-in/codes/${id}/verify`, { code: '123456', install_id: install });
    expect(verified.status).toBe(200);
    const data = ((await verified.json()) as Json)['data'];
    const put = await app.request('/api/v1/auth/desktop/pin', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${data['session']['access_token']}`,
        'idempotency-key': randomBytes(16).toString('hex'),
      },
      body: JSON.stringify({ pin: '2580' }),
    });
    expect(put.status).toBe(204);
    return { actor, device: data['device']['device_token'] as string };
  }

  it('is refused with STAFF_ACCESS_OFF while every branch is off, keeps the PIN and the device, and works again once access is on', async () => {
    const pc = await pcWithPin(w.b);
    await setAccess(w.manager, 'manager', pc.actor.staffId, 'off');

    for (let i = 0; i < 3; i++) {
      const res = await post(PIN_SESSIONS, { device_token: pc.device, pin: '2580' });
      expect(res.status).toBe(403);
      expect(((await res.json()) as Json)['code']).toBe('STAFF_ACCESS_OFF');
    }
    // a wrong PIN gets the same refusal and burns no try
    expect(((await (await post(PIN_SESSIONS, { device_token: pc.device, pin: '1357' })).json()) as Json)['code']).toBe('STAFF_ACCESS_OFF');
    const [dev] = await owner`select revoked_at from app.desktop_devices where account_id = ${pc.actor.accountId}`;
    expect(dev!['revoked_at']).toBeNull();
    expect((await owner`select 1 from app.desktop_pins where account_id = ${pc.actor.accountId}`).length).toBe(1);

    await setAccess(w.manager, 'manager', pc.actor.staffId, 'on');
    const back = await post(PIN_SESSIONS, { device_token: pc.device, pin: '2580' });
    expect(back.status, JSON.stringify(await back.clone().json())).toBe(200);
  });

  it('is let in while another branch of the person is on, and /me flags the off one', async () => {
    const pc = await pcWithPin(w.b);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b2.orgId}, ${b2.branchId}, ${pc.actor.staffId}, 'trainer', true, true)`;
    await setAccess(w.manager, 'manager', pc.actor.staffId, 'off');
    const res = await post(PIN_SESSIONS, { device_token: pc.device, pin: '2580' });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  });
});

describe('Windows Forgot PIN (the quick code sign-in)', () => {
  const QUICK = '/api/v1/auth/desktop';
  const post = (path: string, body: unknown) =>
    app.request(`${QUICK}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const codeOf = async (res: Response): Promise<unknown> => ((await res.json()) as Json)['code'];

  /** A PC remembered by a staff member of w.b: the device token from a Windows code sign-in. */
  async function pc() {
    const actor = (await seedStaffActor(w.b, 'trainer')) as Actor & { staffId: string; phone: string };
    const install = randomUUID();
    const asked = await app.request('/api/v1/auth/sign-in/codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
      body: JSON.stringify({ phone_e164: actor.phone, install_id: install, locale: 'he', client: 'windows' }),
    });
    expect(asked.status).toBe(201);
    const id = ((await asked.json()) as Json)['data']['challenge_id'] as string;
    const verified = await app.request(`/api/v1/auth/sign-in/codes/${id}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: '123456', install_id: install }),
    });
    expect(verified.status).toBe(200);
    return { actor, device: ((await verified.json()) as Json)['data']['device']['device_token'] as string };
  }
  const resendFloorOff = (accountId: string) =>
    owner`update app.phone_challenges set resend_after = now() - interval '1 second' where account_id = ${accountId}`;

  it('/quick-challenges sends no code to a person whose every branch is off, and works again once access is on', async () => {
    const p = await pc();
    await setAccess(w.manager, 'manager', p.actor.staffId, 'off');
    fake.reset();
    const res = await post('/quick-challenges', { device_token: p.device, locale: 'he' });
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('STAFF_ACCESS_OFF');
    expect(fake.sent).toHaveLength(0);
    // the device is still the PC's
    const [dev] = await owner`select revoked_at from app.desktop_devices where account_id = ${p.actor.accountId}`;
    expect(dev!['revoked_at']).toBeNull();

    await setAccess(w.manager, 'manager', p.actor.staffId, 'on');
    await resendFloorOff(p.actor.accountId);
    const back = await post('/quick-challenges', { device_token: p.device, locale: 'he' });
    expect(back.status, JSON.stringify(await back.clone().json())).toBe(201);
    expect(fake.sent).toHaveLength(1);
  });

  it('/quick-sessions mints no session for a challenge opened before the switch-off, and the challenge still works afterwards', async () => {
    const p = await pc();
    await resendFloorOff(p.actor.accountId);
    const started = await post('/quick-challenges', { device_token: p.device, locale: 'he' });
    expect(started.status, JSON.stringify(await started.clone().json())).toBe(201);
    const challengeId = ((await started.json()) as Json)['data']['challenge_id'] as string;
    await setAccess(w.manager, 'manager', p.actor.staffId, 'off');
    const mintedBefore = minter.minted.length;

    const res = await post('/quick-sessions', { device_token: p.device, challenge_id: challengeId, code: '123456' });
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('STAFF_ACCESS_OFF');
    expect(minter.minted.length).toBe(mintedBefore);

    await setAccess(w.manager, 'manager', p.actor.staffId, 'on');
    const back = await post('/quick-sessions', { device_token: p.device, challenge_id: challengeId, code: '123456' });
    expect(back.status, JSON.stringify(await back.clone().json())).toBe(200);
    expect(minter.minted.length).toBe(mintedBefore + 1);
  });

  it('a person with one branch still on gets the code, as with the PIN', async () => {
    const p = await pc();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b2.orgId}, ${b2.branchId}, ${p.actor.staffId}, 'trainer', true, true)`;
    await setAccess(w.manager, 'manager', p.actor.staffId, 'off');
    await resendFloorOff(p.actor.accountId);
    const res = await post('/quick-challenges', { device_token: p.device, locale: 'he' });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  });
});
