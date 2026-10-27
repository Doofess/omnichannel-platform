import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedMemberActor, seedStaffActor, seedPackage, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 14, Task 5: package entry, package expiry extension and the package and credit reads over HTTP, against the
// real database. Time is pinned to Sunday 2027-01-03 08:00 local (the API clock; the database keeps its own).

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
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
  query = '',
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/${path}${query}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

async function newMember(opts: { trainer?: string | null; active?: boolean } = {}): Promise<MemberPerson> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  if (opts.trainer !== undefined && opts.trainer !== null) await assignTrainer(w.b, m.memberId, opts.trainer);
  if (opts.active === false) await owner`update app.member_records set active = false where id = ${m.memberId}`;
  return m;
}
const versionOf = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
const createPackage = async (actor: Actor, role: string, memberId: string, body: Record<string, unknown>): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/packages`, body);
const extend = async (actor: Actor, role: string, memberId: string, pkg: string, body: Record<string, unknown>): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/packages/${pkg}/extend-expiry`, body);

describe('create', () => {
  it('a consultant enters 10 workouts at 15000 agorot with first_trainer for a member with no trainer', async () => {
    const m = await newMember();
    const res = await createPackage(w.consultant, 'consultant', m.memberId, {
      count: 10,
      price_per_workout_minor: 15000,
      expires_on: '2027-06-30',
      first_trainer_staff_id: w.trainerA.staffId,
      expected_member_version: await versionOf(m.memberId),
      reason: 'first purchase',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { package: p, member } = res.body['data'];
    expect(p).toMatchObject({
      member_id: m.memberId,
      count: 10,
      used: 0,
      remaining: 10,
      expires_on: '2027-06-30',
      expired_now: false,
      price_per_workout_minor: 15000,
    });
    expect(p['purchased_at']).toEqual(expect.any(String));
    expect(p['version']).toBeGreaterThanOrEqual(1);
    expect(member).toMatchObject({
      id: m.memberId,
      assigned_trainer: { staff_id: w.trainerA.staffId },
      credit: { available: 10, expired_unused: 0 },
    });

    const ledger = await owner`
      select entry_kind, delta::int as delta, package_id::text as package_id, actor_role, actor_staff_id::text as staff
      from app.credit_ledger where member_id = ${m.memberId}`;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ entry_kind: 'opening', delta: 10, package_id: p['id'], actor_role: 'consultant', staff: w.consultant.staffId });
    const assignments = await owner`
      select trainer_staff_id::text as trainer, valid_until, actor_role from app.trainer_assignments where member_id = ${m.memberId}`;
    expect(assignments).toHaveLength(1);
    expect(assignments[0]).toMatchObject({ trainer: w.trainerA.staffId, valid_until: null, actor_role: 'consultant' });
    const [row] = await owner`
      select workout_history_state, version::int as v from app.member_records where id = ${m.memberId}`;
    expect(row?.['workout_history_state']).toBe('has_purchase');
    expect(member['version']).toBe(row?.['v']);
    const [pk] = await owner`
      select entered_by_staff_id::text as staff, source, price_per_workout_minor from app.workout_packages where id = ${p['id']}`;
    expect(pk).toMatchObject({ staff: w.consultant.staffId, source: 'consultant_entry', price_per_workout_minor: 15000 });
    const audit = await owner`
      select action, subject_kind, actor_role, reason, after_redacted from app.audit_log where subject_id = ${p['id']}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'package.create', actor_role: 'consultant', reason: 'first purchase' });
    expect(audit[0]?.['after_redacted']).toMatchObject({ count: 10, expires_on: '2027-06-30', price_per_workout_minor: 15000 });
  });

  it('a member who already has a trainer needs no first_trainer_staff_id, and the trainer stays', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const res = await createPackage(w.manager, 'manager', m.memberId, { count: 5, expected_member_version: await versionOf(m.memberId) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['package']).toMatchObject({ count: 5, remaining: 5, expires_on: null, price_per_workout_minor: null });
    expect(res.body['data']['member']['assigned_trainer']).toMatchObject({ staff_id: w.trainerA.staffId });
    const n = (await owner`select count(*)::int as n from app.trainer_assignments where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(1);
  });

  it('no current trainer and no first_trainer_staff_id is TRAINER_NOT_ASSIGNED, with nothing written', async () => {
    const m = await newMember();
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { count: 5, expected_member_version: await versionOf(m.memberId) }),
      422,
      'TRAINER_NOT_ASSIGNED',
    );
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(0);
  });

  it('first_trainer_staff_id while a trainer is assigned is INVALID_REQUEST (field first_trainer_staff_id)', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const res = await createPackage(w.consultant, 'consultant', m.memberId, {
      count: 5,
      first_trainer_staff_id: w.trainerB.staffId,
      expected_member_version: await versionOf(m.memberId),
    });
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(res.body['field_errors']).toEqual([expect.objectContaining({ field: 'first_trainer_staff_id' })]);
  });

  it('a trainer without an enabled trainer profile in the branch is PROVIDER_UNAVAILABLE', async () => {
    const m = await newMember();
    const noProfile = (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };
    const v = await versionOf(m.memberId);
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { count: 5, first_trainer_staff_id: noProfile.staffId, expected_member_version: v }),
      422,
      'PROVIDER_UNAVAILABLE',
    );
    const disabled = (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${w.b.orgId}, ${w.b.branchId}, ${disabled.staffId}, 'trainer', false, false)`;
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { count: 5, first_trainer_staff_id: disabled.staffId, expected_member_version: v }),
      422,
      'PROVIDER_UNAVAILABLE',
    );
    // a staff member who is not a trainer at all (a receptionist) is no trainer either
    expectProblem(
      await createPackage(w.consultant, 'consultant', m.memberId, { count: 5, first_trainer_staff_id: w.receptionist.staffId, expected_member_version: v }),
      422,
      'PROVIDER_UNAVAILABLE',
    );
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(0);
  });

  it('expires_on before today is PACKAGE_INVALID; today itself is accepted', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    expectProblem(await createPackage(w.manager, 'manager', m.memberId, { count: 5, expires_on: '2027-01-02', expected_member_version: v }), 400, 'PACKAGE_INVALID');
    const ok = await createPackage(w.manager, 'manager', m.memberId, { count: 5, expires_on: '2027-01-03', expected_member_version: v });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body['data']['package']).toMatchObject({ expires_on: '2027-01-03', expired_now: false });
  });

  it('bad bodies are INVALID_REQUEST', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    for (const bad of [
      { count: 0, expected_member_version: v },
      { count: 501, expected_member_version: v },
      { count: 1.5, expected_member_version: v },
      { count: 5, price_per_workout_minor: -1, expected_member_version: v },
      { count: 5, price_per_workout_minor: 10000001, expected_member_version: v },
      { count: 5, expires_on: '2027-02-30', expected_member_version: v },
      { count: 5, expires_on: 'soon', expected_member_version: v },
      { count: 5, expected_member_version: 0 },
      { count: 5 },
      { count: 5, expected_member_version: v, reason: '   ' },
      { count: 5, expected_member_version: v, bogus: 1 },
    ]) {
      expectProblem(await createPackage(w.manager, 'manager', m.memberId, bad), 400, 'INVALID_REQUEST');
    }
  });

  it('a stale expected_member_version is VERSION_CONFLICT', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const v = await versionOf(m.memberId);
    expect((await createPackage(w.manager, 'manager', m.memberId, { count: 1, expected_member_version: v })).status).toBe(201);
    expectProblem(await createPackage(w.manager, 'manager', m.memberId, { count: 1, expected_member_version: v }), 409, 'VERSION_CONFLICT');
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(1);
  });

  it('a receptionist, a trainer and a member are refused; a manager succeeds; an inactive member may receive a package', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId, active: false });
    const v = await versionOf(m.memberId);
    expectProblem(await createPackage(w.receptionist, 'receptionist', m.memberId, { count: 5, expected_member_version: v }), 403, 'FORBIDDEN');
    expectProblem(await createPackage(w.trainerA, 'trainer', m.memberId, { count: 5, expected_member_version: v }), 403, 'FORBIDDEN');
    expect((await createPackage(m, 'member', m.memberId, { count: 5, expected_member_version: v })).status).toBe(403);
    const none = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(none).toBe(0);
    const res = await createPackage(w.manager, 'manager', m.memberId, { count: 5, expected_member_version: v });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body['data']['member']).toMatchObject({ active: false, bookable: false, credit: { available: 5 } });
  });

  it('an unknown member is NOT_FOUND', async () => {
    expectProblem(await createPackage(w.manager, 'manager', randomUUID(), { count: 5, expected_member_version: 1 }), 404, 'NOT_FOUND');
    expectProblem(await send('POST', w.manager, 'manager', 'members/not-a-uuid/packages', { count: 5, expected_member_version: 1 }), 404, 'NOT_FOUND');
  });

  it('replaying one Idempotency-Key creates one package', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const key = randomUUID();
    const v = await versionOf(m.memberId);
    const go = async () =>
      app.request(`/api/v1/branches/${w.b.branchId}/members/${m.memberId}/packages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await tokenFor(w.manager)}`,
          'x-acting-role': 'manager',
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify({ count: 4, expected_member_version: v }),
      });
    const a = await go();
    const b = await go();
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(((await b.json()) as Json)['data']['package']['id']).toBe(((await a.json()) as Json)['data']['package']['id']);
    const n = (await owner`select count(*)::int as n from app.workout_packages where member_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(1);
  });

  it('create races a booking for the same member: both succeed, no deadlock, no 503', async () => {
    for (let round = 0; round < 4; round++) {
      const m = await newMember({ trainer: w.trainerA.staffId });
      // a purchase time on the seeded package, as the funding rule needs one on both of two equal-expiry packages
      await seedPackage(w.b, m.memberId, { count: 3, purchasedAt: '2026-12-01T10:00:00Z' });
      const hh = `${String(8 + round).padStart(2, '0')}:00`;
      const hh2 = `${String(9 + round).padStart(2, '0')}:00`;
      await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-07', hh), at('2027-01-07', hh2));
      const v = await versionOf(m.memberId);
      const book = async (): Promise<Res> => {
        const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${await tokenFor(m)}`,
            'x-acting-role': 'member',
            'content-type': 'application/json',
            'idempotency-key': randomUUID(),
          },
          body: JSON.stringify({
            provider_staff_id: w.trainerA.staffId,
            appointment_type_id: w.typeT,
            starts_at: at('2027-01-07', hh),
          }),
        });
        return { status: res.status, body: (await res.json()) as Json };
      };
      const [pkg, booked] = await Promise.all([
        createPackage(w.manager, 'manager', m.memberId, { count: 5, expected_member_version: v }),
        book(),
      ]);
      expect([pkg.status, booked.status], JSON.stringify([pkg.body, booked.body])).toEqual([201, 201]);
      const [r] = await owner`
        select coalesce(sum(count), 0)::int as total, coalesce(sum(used), 0)::int as used
        from app.workout_packages where member_id = ${m.memberId}`;
      expect(r).toMatchObject({ total: 8, used: 1 });
    }
  });
});

describe('extend-expiry', () => {
  const pkgOf = async (expiresOn: string | null, member?: MemberPerson) => {
    const m = member ?? (await newMember({ trainer: w.trainerA.staffId }));
    const id = await seedPackage(w.b, m.memberId, { count: 5, ...(expiresOn === null ? {} : { expiresOn }) });
    const [p] = await owner`select version::int as v from app.workout_packages where id = ${id}`;
    return { m, id, v: p!['v'] as number };
  };

  it('a manager moves 2027-01-10 to 2027-02-10, then removes the expiry (D222); each writes an audit row', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    const a = await extend(w.manager, 'manager', m.memberId, id, { expires_on: '2027-02-10', expected_version: v, reason: 'goodwill' });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body['data']).toMatchObject({ id, member_id: m.memberId, expires_on: '2027-02-10', count: 5, remaining: 5 });
    expect(a.body['data']['version']).toBeGreaterThan(v);
    const b = await extend(w.manager, 'manager', m.memberId, id, { expires_on: null, expected_version: a.body['data']['version'], reason: 'lifetime' });
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(b.body['data']['expires_on']).toBeNull();
    const [row] = await owner`select expires_on::text as e from app.workout_packages where id = ${id}`;
    expect(row?.['e']).toBeNull();
    const audit = await owner`
      select action, actor_role, actor_staff_id::text as staff, reason, before_redacted, after_redacted
      from app.audit_log where subject_id = ${id} and action = 'package.extend_expiry' order by created_at, id`;
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ actor_role: 'manager', staff: w.manager.staffId, reason: 'goodwill' });
    expect(audit[0]?.['before_redacted']).toMatchObject({ expires_on: '2027-01-10' });
    expect(audit[0]?.['after_redacted']).toMatchObject({ expires_on: '2027-02-10' });
    expect(audit[1]?.['before_redacted']).toMatchObject({ expires_on: '2027-02-10' });
    expect(audit[1]?.['after_redacted']).toMatchObject({ expires_on: null });
  });

  it('an earlier or equal date is EXPIRY_NOT_EXTENDED; from no expiry is EXPIRY_NOT_EXTENDED', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    for (const d of ['2027-01-10', '2027-01-09']) {
      expectProblem(await extend(w.manager, 'manager', m.memberId, id, { expires_on: d, expected_version: v, reason: 'x' }), 422, 'EXPIRY_NOT_EXTENDED');
    }
    const none = await pkgOf(null);
    for (const d of ['2027-03-01', null]) {
      expectProblem(await extend(w.manager, 'manager', none.m.memberId, none.id, { expires_on: d, expected_version: none.v, reason: 'x' }), 422, 'EXPIRY_NOT_EXTENDED');
    }
    const audits = (await owner`select count(*)::int as n from app.audit_log where subject_id in (${id}, ${none.id})`)[0]!['n'];
    expect(audits).toBe(0);
  });

  it('a consultant, a trainer and a receptionist are FORBIDDEN, with the expiry unchanged', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    for (const [role, actor] of [['consultant', w.consultant], ['trainer', w.trainerA], ['receptionist', w.receptionist]] as const) {
      expectProblem(await extend(actor, role, m.memberId, id, { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 403, 'FORBIDDEN');
    }
    const [row] = await owner`select expires_on::text as e from app.workout_packages where id = ${id}`;
    expect(row?.['e']).toBe('2027-01-10');
  });

  it('a missing or blank reason or a missing expires_on is INVALID_REQUEST', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    for (const bad of [
      { expires_on: '2027-03-01', expected_version: v },
      { expires_on: '2027-03-01', expected_version: v, reason: '  ' },
      { expected_version: v, reason: 'x' },
      { expires_on: '2027-03-01', reason: 'x' },
      { expires_on: 'tomorrow', expected_version: v, reason: 'x' },
    ]) {
      expectProblem(await extend(w.manager, 'manager', m.memberId, id, bad), 400, 'INVALID_REQUEST');
    }
  });

  it('a stale expected_version is VERSION_CONFLICT; a package of another member or an unknown one is NOT_FOUND', async () => {
    const { m, id, v } = await pkgOf('2027-01-10');
    expectProblem(await extend(w.manager, 'manager', m.memberId, id, { expires_on: '2027-03-01', expected_version: v + 5, reason: 'x' }), 409, 'VERSION_CONFLICT');
    const other = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await extend(w.manager, 'manager', other.memberId, id, { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 404, 'NOT_FOUND');
    expectProblem(await extend(w.manager, 'manager', m.memberId, randomUUID(), { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 404, 'NOT_FOUND');
    expectProblem(await extend(w.manager, 'manager', m.memberId, 'nope', { expires_on: '2027-03-01', expected_version: v, reason: 'x' }), 404, 'NOT_FOUND');
  });

  it('extending into the past is PACKAGE_INVALID', async () => {
    const { m, id, v } = await pkgOf('2026-12-01');
    expectProblem(await extend(w.manager, 'manager', m.memberId, id, { expires_on: '2026-12-15', expected_version: v, reason: 'x' }), 400, 'PACKAGE_INVALID');
  });
});

describe('reads', () => {
  it('a member reads own packages and credits without staff reasons or actors; the credit rows tell the story', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const a = await seedPackage(w.b, m.memberId, { count: 5, expiresOn: '2027-06-30' });
    const b = await seedPackage(w.b, m.memberId, { count: 3, expiresOn: '2026-12-01' });
    const pk = await send('GET', m, 'member', `members/${m.memberId}/packages`);
    expect(pk.status, JSON.stringify(pk.body)).toBe(200);
    const rows = pk.body['data'] as Json[];
    expect(rows.map((r) => r['id']).sort()).toEqual([a, b].sort());
    expect(rows.find((r) => r['id'] === a)).toMatchObject({ member_id: m.memberId, count: 5, used: 0, remaining: 5, expired_now: false, expires_on: '2027-06-30' });
    expect(rows.find((r) => r['id'] === b)).toMatchObject({ expired_now: true, price_per_workout_minor: null });
    expect(pk.body['page']).toMatchObject({ has_more: false, next_cursor: null });

    const cr = await send('GET', m, 'member', `members/${m.memberId}/credits`);
    expect(cr.status, JSON.stringify(cr.body)).toBe(200);
    const entries = cr.body['data'] as Json[];
    expect(entries).toHaveLength(2);
    for (const e of entries) {
      expect(e).toMatchObject({ kind: 'opening', appointment_id: null });
      expect([a, b]).toContain(e['package_id']);
      expect(e['reason']).toBeUndefined();
      expect(e['actor']).toBeUndefined();
    }
    expect(entries.map((e) => e['delta']).sort()).toEqual([3, 5]);
    // another member's records are not visible
    const other = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await send('GET', m, 'member', `members/${other.memberId}/packages`), 404, 'NOT_FOUND');
    expectProblem(await send('GET', m, 'member', `members/${other.memberId}/credits`), 404, 'NOT_FOUND');
  });

  it('the current trainer, a consultant and a manager read packages and credits, credits with reason and actor', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    const p = await seedPackage(w.b, m.memberId, { count: 5 });
    for (const [role, actor] of [['trainer', w.trainerA], ['consultant', w.consultant], ['manager', w.manager]] as const) {
      const pk = await send('GET', actor, role, `members/${m.memberId}/packages`);
      expect(pk.status, `${role} ${JSON.stringify(pk.body)}`).toBe(200);
      expect((pk.body['data'] as Json[]).map((r) => r['id'])).toEqual([p]);
      const cr = await send('GET', actor, role, `members/${m.memberId}/credits`);
      expect(cr.status, `${role} ${JSON.stringify(cr.body)}`).toBe(200);
      expect(cr.body['data'][0]).toMatchObject({ kind: 'opening', delta: 5, package_id: p, reason: 'opening balance', actor: { role: 'consultant' } });
      expect(cr.body['data'][0]['actor']['id']).toEqual(expect.any(String));
    }
  });

  it('a former trainer gets FORBIDDEN (D133) and a receptionist sees no workout entries; a trainer who never had the member gets NOT_FOUND', async () => {
    // mB's first trainer (trainerB) still has an appointment with them, so the member stays visible after the hand-over.
    const mb = w.mB.memberId;
    await owner`update app.trainer_assignments set valid_until = now() - interval '1 minute' where member_id = ${mb} and valid_until is null`;
    await owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${mb}, ${w.trainerA.staffId}, now() - interval '1 minute', 'hand-over', 'manager')`;
    for (const path of ['packages', 'credits']) {
      expectProblem(await send('GET', w.trainerB, 'trainer', `members/${mb}/${path}`), 403, 'FORBIDDEN');
      // a receptionist may read the list (plan 21, ruling 4) but sees counselling only: no personal workout entry (D133)
      const rec = await send('GET', w.receptionist, 'receptionist', `members/${mb}/${path}`);
      expect(rec.status).toBe(200);
      expect(rec.body['data']).toEqual([]);
      expect((await send('GET', w.trainerA, 'trainer', `members/${mb}/${path}`)).status).toBe(200);
    }
    const stranger = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await send('GET', w.trainerB, 'trainer', `members/${stranger.memberId}/packages`), 404, 'NOT_FOUND');
    expectProblem(await send('GET', w.trainerB, 'trainer', `members/${stranger.memberId}/credits`), 404, 'NOT_FOUND');
  });

  it('pages with a cursor and refuses bad query values', async () => {
    const m = await newMember({ trainer: w.trainerA.staffId });
    for (let i = 0; i < 5; i++) await seedPackage(w.b, m.memberId, { count: i + 1 });
    for (const path of ['packages', 'credits']) {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res: Res = await send('GET', w.manager, 'manager', `members/${m.memberId}/${path}`, undefined, `?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        seen.push(...(res.body['data'] as Json[]).map((r) => r['id']));
        cursor = res.body['page']['next_cursor'];
        pages++;
      } while (cursor !== null && pages < 20);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(5);
    }
    for (const q of ['?limit=0', '?limit=101', '?bogus=1']) {
      expectProblem(await send('GET', w.manager, 'manager', `members/${m.memberId}/packages`, undefined, q), 400, 'INVALID_REQUEST');
    }
    expectProblem(await send('GET', w.manager, 'manager', `members/${m.memberId}/credits`, undefined, '?cursor=zzz'), 400, 'INVALID_CURSOR');
  });

  it('credits list the consume rows of bookings with their appointment', async () => {
    const res = await send('GET', w.manager, 'manager', `members/${w.mA.memberId}/credits`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const entries = res.body['data'] as Json[];
    expect(entries.map((e) => e['kind'])).toEqual(expect.arrayContaining(['opening', 'consume']));
    expect(entries.find((e) => e['kind'] === 'consume')).toMatchObject({ delta: -1, appointment_id: expect.any(String) });
  });
});

// Plan 15, Task 4: couples packages (D205, D218, D222). A couples purchase is two rows, one per partner, equal in count,
// price and expiry; the personal credit is untouched.
describe('couples packages', () => {
  const linkPair = async (a: MemberPerson, b: MemberPerson): Promise<Json> => {
    const res = await send('POST', w.consultant, 'consultant', 'couples', {
      member_ids: [a.memberId, b.memberId],
      expected_member_versions: [await versionOf(a.memberId), await versionOf(b.memberId)],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body['data']['couple'] as Json;
  };
  const newPair = async (): Promise<{ a: MemberPerson; b: MemberPerson; couple: Json }> => {
    const a = await newMember({ trainer: w.trainerA.staffId });
    const b = await newMember({ trainer: w.trainerA.staffId });
    return { a, b, couple: await linkPair(a, b) };
  };
  const card = async (memberId: string): Promise<Json> => {
    const res = await send('GET', w.manager, 'manager', `members/${memberId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body['data'] as Json;
  };
  const enter = async (a: MemberPerson, body: Record<string, unknown> = {}): Promise<Res> =>
    createPackage(w.consultant, 'consultant', a.memberId, {
      kind: 'couples',
      count: 10,
      price_per_workout_minor: 15000,
      expires_on: '2027-03-01',
      expected_member_version: await versionOf(a.memberId),
      ...body,
    });

  it('a consultant enters a couples package on A: B gets an identical row, both have opening entries, personal credit is unchanged', async () => {
    const { a, b } = await newPair();
    await seedPackage(w.b, a.memberId, { count: 4 });
    const res = await enter(a);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { packages, member } = res.body['data'];
    expect(packages).toHaveLength(2);
    expect(packages[0]).toMatchObject({
      member_id: a.memberId,
      kind: 'couples',
      count: 10,
      used: 0,
      remaining: 10,
      expires_on: '2027-03-01',
      price_per_workout_minor: 15000,
    });
    expect(packages[1]).toMatchObject({ member_id: b.memberId, kind: 'couples', count: 10, expires_on: '2027-03-01', price_per_workout_minor: 15000 });
    expect(packages[0].couple_purchase_id).toEqual(expect.any(String));
    expect(packages[1].couple_purchase_id).toBe(packages[0].couple_purchase_id);
    expect(member).toMatchObject({ id: a.memberId, couples_credit: { available: 10 }, credit: { available: 4 } });

    for (const p of packages as Json[]) {
      const ledger = await owner`
        select entry_kind, delta::int as delta, member_id::text as member_id from app.credit_ledger where package_id = ${p['id']}`;
      expect(ledger).toEqual([{ entry_kind: 'opening', delta: 10, member_id: p['member_id'] }]);
    }
    expect(await card(a.memberId)).toMatchObject({ couples_credit: { available: 10 }, credit: { available: 4 } });
    expect(await card(b.memberId)).toMatchObject({ couples_credit: { available: 10 }, credit: { available: 0 } });
    const audit = await owner`select count(*)::int as n from app.audit_log where action = 'package.create' and subject_id in (${packages[0].id}, ${packages[1].id})`;
    expect(audit[0]!['n']).toBe(2);
  });

  it('the package list and the credit entries carry the kind and the purchase', async () => {
    const { a } = await newPair();
    await seedPackage(w.b, a.memberId, { count: 2 });
    const res = await enter(a);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const list = await send('GET', w.manager, 'manager', `members/${a.memberId}/packages`);
    const rows = list.body['data'] as Json[];
    expect(rows.map((r) => r['kind']).sort()).toEqual(['couples', 'personal']);
    expect(rows.find((r) => r['kind'] === 'personal')!['couple_purchase_id']).toBeNull();
    expect(rows.find((r) => r['kind'] === 'couples')!['couple_purchase_id']).toBe(res.body['data']['packages'][0]['couple_purchase_id']);
    const credits = await send('GET', w.manager, 'manager', `members/${a.memberId}/credits`);
    const entries = credits.body['data'] as Json[];
    expect(entries.find((e) => e['package_id'] === res.body['data']['packages'][0]['id'])).toMatchObject({
      kind: 'opening',
      package_kind: 'couples',
      couple_purchase_id: res.body['data']['packages'][0]['couple_purchase_id'],
    });
  });

  it('a couples entry on an unlinked member is COUPLE_REQUIRED; a first trainer on a couples entry is INVALID_REQUEST; nothing is written', async () => {
    const solo = await newMember({ trainer: w.trainerA.staffId });
    expectProblem(await enter(solo), 409, 'COUPLE_REQUIRED');
    const { a } = await newPair();
    expectProblem(await enter(a, { first_trainer_staff_id: w.trainerB.staffId }), 400, 'INVALID_REQUEST');
    expectProblem(await enter(a, { trainer_staff_id: w.trainerB.staffId }), 400, 'INVALID_REQUEST');
    for (const id of [solo.memberId, a.memberId]) {
      expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${id}`)[0]!['n']).toBe(0);
    }
  });

  it('a stale expected_member_version is VERSION_CONFLICT; a receptionist and a trainer are FORBIDDEN', async () => {
    const { a } = await newPair();
    const v = await versionOf(a.memberId);
    expectProblem(await enter(a, { expected_member_version: v + 5 }), 409, 'VERSION_CONFLICT');
    expectProblem(await createPackage(w.receptionist, 'receptionist', a.memberId, { kind: 'couples', count: 2, expected_member_version: v }), 403, 'FORBIDDEN');
    expectProblem(await createPackage(w.trainerA, 'trainer', a.memberId, { kind: 'couples', count: 2, expected_member_version: v }), 403, 'FORBIDDEN');
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${a.memberId}`)[0]!['n']).toBe(0);
  });

  it('a manager extending the expiry of B moves both rows; removing it removes it on both (D218, D222)', async () => {
    const { a, b } = await newPair();
    const entered = await enter(a);
    expect(entered.status, JSON.stringify(entered.body)).toBe(201);
    const [pa, pb] = entered.body['data']['packages'] as Json[];
    const res = await extend(w.manager, 'manager', b.memberId, pb!['id'], {
      expires_on: '2027-06-01',
      expected_version: pb!['version'],
      reason: 'goodwill',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id: pb!['id'], member_id: b.memberId, expires_on: '2027-06-01', kind: 'couples' });
    const rows = await owner`select expires_on::text as expires_on from app.workout_packages where id in (${pa!['id']}, ${pb!['id']})`;
    expect(rows.map((r) => r['expires_on'])).toEqual(['2027-06-01', '2027-06-01']);
    const audit = await owner`select count(*)::int as n from app.audit_log where action = 'package.extend_expiry' and subject_id in (${pa!['id']}, ${pb!['id']})`;
    expect(audit[0]!['n']).toBe(2);

    const [cur] = await owner`select version::int as v from app.workout_packages where id = ${pa!['id']}`;
    const removed = await extend(w.manager, 'manager', a.memberId, pa!['id'], { expires_on: null, expected_version: cur!['v'], reason: 'no expiry' });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    const after = await owner`select expires_on::text as expires_on from app.workout_packages where id in (${pa!['id']}, ${pb!['id']})`;
    expect(after.map((r) => r['expires_on'])).toEqual([null, null]);
  });

  it('a stale package version on a couples extension is VERSION_CONFLICT and neither row moves', async () => {
    const { a, b } = await newPair();
    const [pa, pb] = (await enter(a)).body['data']['packages'] as Json[];
    expectProblem(
      await extend(w.manager, 'manager', b.memberId, pb!['id'], { expires_on: '2027-06-01', expected_version: pb!['version'] + 3, reason: 'x' }),
      409,
      'VERSION_CONFLICT',
    );
    const rows = await owner`select expires_on::text as expires_on from app.workout_packages where id in (${pa!['id']}, ${pb!['id']})`;
    expect(rows.map((r) => r['expires_on'])).toEqual(['2027-03-01', '2027-03-01']);
  });

  it('unlink then relink A with C (Review Focus 4): the leftover credit stays, a new purchase credits A and C, never B', async () => {
    const { a, b, couple } = await newPair();
    const first = await enter(a, { count: 5 });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const unlinked = await send('POST', w.consultant, 'consultant', `couples/${couple['id']}/unlink`, {
      reason: 'they stopped training together',
      expected_version: couple['version'],
    });
    expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
    // unlinked: the leftover credit is still on both cards, and a couples entry needs a partner
    expect(await card(a.memberId)).toMatchObject({ couple_id: null, couples_credit: { available: 5 } });
    expect(await card(b.memberId)).toMatchObject({ couple_id: null, couples_credit: { available: 5 } });
    expectProblem(await enter(a), 409, 'COUPLE_REQUIRED');

    const c = await newMember({ trainer: w.trainerA.staffId });
    await linkPair(a, c);
    expect(await card(a.memberId)).toMatchObject({ partner: { member_id: c.memberId }, couples_credit: { available: 5 } });
    const second = await enter(a, { count: 8 });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const [pa, pc] = second.body['data']['packages'] as Json[];
    expect([pa!['member_id'], pc!['member_id']]).toEqual([a.memberId, c.memberId]);
    expect(await card(a.memberId)).toMatchObject({ couples_credit: { available: 13 } });
    expect(await card(c.memberId)).toMatchObject({ couples_credit: { available: 8 } });
    expect(await card(b.memberId)).toMatchObject({ couples_credit: { available: 5 } });
    expect((await owner`select count(*)::int as n from app.workout_packages where member_id = ${b.memberId}`)[0]!['n']).toBe(1);
  });
});
